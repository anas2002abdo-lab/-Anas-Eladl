import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';
import 'scratch_coupon_tab.dart';

class RewardsScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final bool isGuest;
  final VoidCallback? onRequireAuth;
  final void Function(Map<String, dynamic> reward) onUseRewardNow;
  final VoidCallback? onDataChanged;
  final int initialTab;

  const RewardsScreen({
    super.key,
    required this.api,
    this.isGuest = false,
    this.onRequireAuth,
    required this.onUseRewardNow,
    this.onDataChanged,
    this.initialTab = 0,
  });

  @override
  State<RewardsScreen> createState() => _RewardsScreenState();
}

class _RewardsScreenState extends State<RewardsScreen> with TickerProviderStateMixin {
  bool _loading = true;
  bool _disabled = false;
  String? _error;
  Map<String, dynamic> _data = const {};
  late int _tabIndex; // 0: الصناديق | 1: كوبون الخدش | 2: مكافآتي | 3: المفاتيح
  String _selectedBoxId = '';
  bool _isOpening = false;
  Map<String, dynamic>? _revealedOpening;
  String _currentOpenIdemKey = '';
  Map<String, dynamic>? _radarChallenge;
  String _radarResult = '';
  bool _radarBusy = false;

  late final AnimationController _ambientCtrl;
  late final AnimationController _openCtrl;

  @override
  void initState() {
    super.initState();
    _tabIndex = widget.initialTab.clamp(0, 3);
    _ambientCtrl = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 5),
    )..repeat();
    _openCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1250),
    );
    _load();
  }

  @override
  void dispose() {
    _ambientCtrl.dispose();
    _openCtrl.dispose();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    if (!quiet) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final radar = await widget.api.getMyRadarChallenge();
      if (mounted && radar['enabled'] == true && radar['challenge'] is Map) {
        setState(() => _radarChallenge = Map<String, dynamic>.from(radar['challenge'] as Map));
      }
    } catch (_) {}
    try {
      final res = await widget.api.getMyRewards();
      if (!mounted) return;
      final boxes = ((res['boxes'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final pending = res['pending_reveal'] is Map
          ? Map<String, dynamic>.from(res['pending_reveal'] as Map)
          : null;

      String nextBox = _selectedBoxId;
      if (boxes.isNotEmpty && !boxes.any((b) => '${b['id']}' == nextBox)) {
        final ready = boxes.firstWhere(
          (b) => b['can_open'] == true,
          orElse: () => boxes.first,
        );
        nextBox = '${ready['id']}';
      }

      setState(() {
        _data = res;
        _disabled = false;
        _selectedBoxId = nextBox;
        _revealedOpening = pending != null
            ? {
                'opening_id': '${pending['opening_id'] ?? ''}',
                'box_name_ar': '${pending['box_name_ar'] ?? ''}',
                'reward': pending,
              }
            : null;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      final msg = e.toString().replaceFirst('Exception: ', '');
      setState(() {
        _disabled = msg.contains('متوقف') || msg.contains('403');
        _error = msg;
        _loading = false;
      });
    }
  }

  String _rewardBadgeText(Map<String, dynamic> rw) {
    final vt = '${rw['value_type'] ?? ''}';
    final rt = '${rw['reward_type'] ?? ''}';
    final val = (rw['discount_value'] is num) ? (rw['discount_value'] as num).toDouble() : 0.0;
    if (vt == 'free_delivery' || rt == 'free_delivery') return 'توصيل مجاني 100%';
    if (vt == 'percent') return 'خصم ${val.toStringAsFixed(val.truncateToDouble() == val ? 0 : 1)}%';
    if (vt == 'fixed' && val > 0) return 'خصم ${val.toStringAsFixed(0)} ج.م';
    if (vt == 'free_product' || rt == 'free_product' || rt == 'bogo') return 'منتج مجاني بسعر 0 ج.م';
    if (vt == 'gift' || rt == 'free_merchant_gift' || rt == 'threshold_gift') {
      final g = '${rw['gift_item_name_ar'] ?? ''}'.trim();
      return g.isNotEmpty ? 'هدية: $g' : 'هدية مجانية';
    }
    if (vt == 'upgrade' || rt == 'free_upgrade') {
      final u = '${rw['upgrade_label_ar'] ?? ''}'.trim();
      return u.isNotEmpty ? 'ترقية: $u' : 'ترقية مجانية';
    }
    return 'مكافأة حصرية';
  }

  Future<void> _handleOpenBox(Map<String, dynamic> box) async {
    if (widget.isGuest) {
      widget.onRequireAuth?.call();
      return;
    }
    if (_isOpening || box['can_open'] != true) return;
    HapticFeedback.mediumImpact();
    setState(() {
      _isOpening = true;
      _error = null;
    });
    _openCtrl.forward(from: 0);

    if (_currentOpenIdemKey.isEmpty) {
      _currentOpenIdemKey = 'rw_${box['id']}_${DateTime.now().millisecondsSinceEpoch}';
    }

    try {
      final results = await Future.wait([
        widget.api.openRewardBox('${box['id']}', idempotencyKey: _currentOpenIdemKey),
        Future<void>.delayed(const Duration(milliseconds: 1150)),
      ]);
      final res = results.first as Map<String, dynamic>;
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      final reward = res['reward'] is Map
          ? Map<String, dynamic>.from(res['reward'] as Map)
          : <String, dynamic>{};
      setState(() {
        _isOpening = false;
        _revealedOpening = {
          'opening_id': '${res['opening_id'] ?? ''}',
          'box_name_ar': '${res['box_name_ar'] ?? box['name_ar'] ?? ''}',
          'reward': reward,
        };
        if (_data['account'] is Map) {
          final acct = Map<String, dynamic>.from(_data['account'] as Map);
          acct['available_keys'] = res['available_keys'] ?? acct['available_keys'];
          _data = {..._data, 'account': acct};
        }
      });
      widget.onDataChanged?.call();
    } catch (e) {
      if (!mounted) return;
      _openCtrl.reset();
      _currentOpenIdemKey = '';
      setState(() {
        _isOpening = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _acknowledgeAndProceed(bool useNow) async {
    final open = _revealedOpening;
    if (open == null) return;
    final openId = '${open['opening_id'] ?? ''}';
    final reward = open['reward'] is Map
        ? Map<String, dynamic>.from(open['reward'] as Map)
        : <String, dynamic>{};
    if (openId.isNotEmpty) {
      try {
        await widget.api.acknowledgeRewardOpening(openId);
      } catch (_) {}
    }
    _currentOpenIdemKey = '';
    setState(() => _revealedOpening = null);
    widget.onDataChanged?.call();

    if (useNow) {
      if (mounted) {
        Navigator.of(context).pop();
        widget.onUseRewardNow(reward);
      }
      return;
    }

    await _load();
    if (mounted) {
      setState(() => _tabIndex = 2);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم حفظ الجائزة في قسم «مكافآتي» بنجاح')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final settings = (_data['settings'] is Map)
        ? Map<String, dynamic>.from(_data['settings'] as Map)
        : const <String, dynamic>{};
    final account = (_data['account'] is Map)
        ? Map<String, dynamic>.from(_data['account'] as Map)
        : const <String, dynamic>{};
    final boxes = ((_data['boxes'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final myRewards = ((_data['my_rewards'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final keyHistory = ((_data['key_history'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    final availableKeys = (account['available_keys'] is num) ? (account['available_keys'] as num).toInt() : 0;
    final selectedBox = boxes.isEmpty
        ? null
        : boxes.firstWhere((b) => '${b['id']}' == _selectedBoxId, orElse: () => boxes.first);
    final availableRewardsCount = myRewards
        .where((r) => '${r['status']}' == 'available' && '${r['approval_status']}' == 'approved')
        .length;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: const Color(0xFFF6F7F9),
        appBar: AppBar(
          backgroundColor: const Color(0xFF24070A),
          foregroundColor: Colors.white,
          title: Text(
            '${settings['system_name_ar'] ?? 'افتحها من اطلبها'}',
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
          ),
          actions: [
            Container(
              margin: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: Colors.amber.withValues(alpha: 0.18),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.amber.withValues(alpha: 0.45)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.vpn_key_rounded, size: 16, color: Color(0xFFFCD34D)),
                  const SizedBox(width: 5),
                  Text(
                    '$availableKeys',
                    style: const TextStyle(color: Color(0xFFFCD34D), fontWeight: FontWeight.w900, fontSize: 13),
                  ),
                ],
              ),
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator(color: Color(0xFFA92224)))
            : _disabled
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          _buildRadarCard(),
                          const SizedBox(height: 16),
                          const Icon(Icons.lock_outline_rounded, size: 52, color: Colors.grey),
                          const SizedBox(height: 12),
                          const Text(
                            'قسم المكافآت غير متاح حاليًا',
                            style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
                          ),
                          const SizedBox(height: 16),
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFA92224), foregroundColor: Colors.white),
                            onPressed: () => Navigator.of(context).pop(),
                            child: const Text('العودة للرئيسية'),
                          ),
                        ],
                      ),
                    ),
                  )
                : Column(
                    children: [
                      _buildRadarCard(),
                      // Tabs bar
                      Container(
                        color: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        child: Row(
                          children: [
                            _buildTabBtn(0, 'الصناديق', Icons.card_giftcard_rounded),
                            const SizedBox(width: 6),
                            _buildTabBtn(1, 'كوبون الخدش', Icons.confirmation_number_rounded),
                            const SizedBox(width: 6),
                            _buildTabBtn(2, 'مكافآتي ($availableRewardsCount)', Icons.redeem_rounded),
                            const SizedBox(width: 6),
                            _buildTabBtn(3, 'المفاتيح', Icons.history_rounded),
                          ],
                        ),
                      ),
                      if (_error != null)
                        Container(
                          width: double.infinity,
                          margin: const EdgeInsets.fromLTRB(12, 10, 12, 0),
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFFF1F2),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: const Color(0xFFFECDD3)),
                          ),
                          child: Text(_error!, style: const TextStyle(color: Color(0xFF9F1239), fontSize: 12, fontWeight: FontWeight.w700)),
                        ),
                      Expanded(
                        child: RefreshIndicator(
                          onRefresh: _load,
                          color: const Color(0xFFA92224),
                          child: _tabIndex == 0
                              ? _buildChestsTab(selectedBox, boxes, availableKeys, settings)
                              : _tabIndex == 1
                                  ? ScratchCouponTab(
                                      api: widget.api,
                                      isGuest: widget.isGuest,
                                      onRequireAuth: widget.onRequireAuth,
                                      onKeysChanged: () {
                                        widget.onDataChanged?.call();
                                        _load(quiet: true);
                                      },
                                    )
                                  : _tabIndex == 2
                                      ? _buildMyRewardsTab(myRewards)
                                      : _buildKeyHistoryTab(account, keyHistory),
                        ),
                      ),
                    ],
                  ),
      ),
    );
  }


  Future<void> _answerRadar(bool hasOrder) async {
    final ch = _radarChallenge;
    if (ch == null || _radarBusy) return;
    setState(() => _radarBusy = true);
    try {
      final res = await widget.api.answerRadarChallenge('${ch['id']}', hasOrder);
      if (!mounted) return;
      setState(() {
        _radarResult = '${res['message_ar'] ?? res['error'] ?? ''}';
        _radarChallenge = null;
        _radarBusy = false;
      });
      widget.onDataChanged?.call();
      await _load();
    } catch (_) {
      if (mounted) {
        setState(() {
          _radarResult = 'حصلت مشكلة، حاول تاني.';
          _radarBusy = false;
        });
      }
    }
  }

  Widget _buildRadarCard() {
    if (_radarChallenge == null && _radarResult.isEmpty) return const SizedBox.shrink();
    final options = ((_radarChallenge?['options'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(12, 10, 12, 0),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [Color(0xFFA92224), Color(0xFFD97706)]),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.radar_rounded, color: Colors.white, size: 20),
              SizedBox(width: 6),
              Text('رادار اطلبها – تحدي المفتاح 🔑',
                  style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 15)),
            ],
          ),
          const SizedBox(height: 8),
          if (_radarResult.isNotEmpty)
            Text(_radarResult,
                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 14))
          else ...[
            Text('${_radarChallenge?['question_ar'] ?? ''}',
                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 14)),
            const SizedBox(height: 10),
            Row(
              children: [
                for (final opt in options) ...[
                  Expanded(
                    child: ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: const Color(0xFFA92224),
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: _radarBusy ? null : () => _answerRadar(opt['value'] == true),
                      child: Text('${opt['label_ar'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.w900)),
                    ),
                  ),
                  const SizedBox(width: 8),
                ],
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildTabBtn(int index, String label, IconData icon) {
    final active = _tabIndex == index;
    return Expanded(
      child: InkWell(
        onTap: () => setState(() => _tabIndex = index),
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 6),
          decoration: BoxDecoration(
            color: active ? const Color(0xFFA92224) : const Color(0xFFF1F5F9),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 15, color: active ? Colors.white : const Color(0xFF475569)),
              const SizedBox(width: 4),
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w800,
                    color: active ? Colors.white : const Color(0xFF475569),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildChestsTab(
    Map<String, dynamic>? selectedBox,
    List<Map<String, dynamic>> boxes,
    int availableKeys,
    Map<String, dynamic> settings,
  ) {
    final reqKeys = selectedBox != null && selectedBox['required_keys'] is num
        ? math.max(1, (selectedBox['required_keys'] as num).toInt())
        : 3;
    final remaining = math.max(0, reqKeys - availableKeys);
    final progress = (availableKeys / reqKeys).clamp(0.0, 1.0);
    final canOpen = !widget.isGuest && selectedBox != null && selectedBox['can_open'] == true && _revealedOpening == null;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Cinematic Smoke + Golden Particles + 3D Chest Stage
        Container(
          constraints: const BoxConstraints(minHeight: 370),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            border: Border.all(color: const Color(0x66F59E0B)),
            gradient: const RadialGradient(
              center: Alignment(0, -0.15),
              radius: 0.95,
              colors: [
                Color(0xFF6B1A16),
                Color(0xFF2B080B),
                Color(0xFF120305),
              ],
            ),
            boxShadow: const [
              BoxShadow(color: Color(0x33000000), blurRadius: 18, offset: Offset(0, 8)),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(24),
            child: Stack(
              alignment: Alignment.center,
              children: [
                // Animated Volumetric Smoke & Golden Particles Painter
                Positioned.fill(
                  child: AnimatedBuilder(
                    animation: _ambientCtrl,
                    builder: (_, __) => CustomPaint(
                      painter: _RewardsSmokeAndGoldPainter(
                        t: _ambientCtrl.value,
                        burst: _openCtrl.value,
                      ),
                    ),
                  ),
                ),

                Padding(
                  padding: const EdgeInsets.all(20),
                  child: _revealedOpening != null
                      ? _buildRevealedPrizeView(_revealedOpening!)
                      : Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (canOpen)
                              Container(
                                margin: const EdgeInsets.only(bottom: 10),
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                                decoration: BoxDecoration(
                                  color: Colors.amber.withValues(alpha: 0.2),
                                  borderRadius: BorderRadius.circular(20),
                                  border: Border.all(color: const Color(0x99FCD34D)),
                                ),
                                child: const Text(
                                  '✨ جمعت المفاتيح المطلوبة! صندوقك جاهز للفتح الآن',
                                  style: TextStyle(color: Color(0xFFFDE68A), fontSize: 11.5, fontWeight: FontWeight.w800),
                                ),
                              ),
                            Text(
                              '${selectedBox?['name_ar'] ?? 'صندوق اطلبها الذهبي'}',
                              style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900),
                            ),
                            if ('${selectedBox?['description_ar'] ?? ''}'.isNotEmpty) ...[
                              const SizedBox(height: 4),
                              Text(
                                '${selectedBox?['description_ar']}',
                                textAlign: TextAlign.center,
                                style: const TextStyle(color: Color(0xCCFDE68A), fontSize: 12),
                              ),
                            ],
                            const SizedBox(height: 18),

                            // Animated 3D Chest Visual
                            AnimatedBuilder(
                              animation: Listenable.merge([_ambientCtrl, _openCtrl]),
                              builder: (_, child) {
                                final hover = math.sin(_ambientCtrl.value * math.pi * 2) * 6;
                                final shake = _isOpening
                                    ? math.sin(_openCtrl.value * math.pi * 12) * 0.08
                                    : 0.0;
                                final scale = _isOpening ? (1.0 + _openCtrl.value * 0.14) : 1.0;
                                return Transform.translate(
                                  offset: Offset(0, _isOpening ? -4 : hover),
                                  child: Transform.rotate(
                                    angle: shake,
                                    child: Transform.scale(scale: scale, child: child),
                                  ),
                                );
                              },
                              child: Container(
                                width: 138,
                                height: 138,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  gradient: RadialGradient(
                                    colors: [
                                      Colors.amber.withValues(alpha: canOpen || _isOpening ? 0.55 : 0.2),
                                      Colors.transparent,
                                    ],
                                  ),
                                ),
                                child: Center(
                                  child: Container(
                                    width: 104,
                                    height: 92,
                                    decoration: BoxDecoration(
                                      borderRadius: BorderRadius.circular(20),
                                      gradient: const LinearGradient(
                                        begin: Alignment.topCenter,
                                        end: Alignment.bottomCenter,
                                        colors: [Color(0xFFC4282A), Color(0xFF5A0B0E)],
                                      ),
                                      border: Border.all(color: const Color(0xFFF59E0B), width: 3.5),
                                      boxShadow: const [
                                        BoxShadow(color: Color(0x66F59E0B), blurRadius: 24),
                                      ],
                                    ),
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      children: [
                                        Icon(
                                          _isOpening ? Icons.auto_awesome_rounded : Icons.card_giftcard_rounded,
                                          size: 46,
                                          color: const Color(0xFFFDE68A),
                                        ),
                                        Container(
                                          margin: const EdgeInsets.only(top: 4),
                                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFFF59E0B),
                                            borderRadius: BorderRadius.circular(8),
                                          ),
                                          child: Text(
                                            '🔑 $reqKeys',
                                            style: const TextStyle(
                                              color: Color(0xFF21070A),
                                              fontSize: 10,
                                              fontWeight: FontWeight.w900,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),

                            const SizedBox(height: 18),

                            // Keys progress bar
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: Colors.black.withValues(alpha: 0.35),
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(color: Colors.white.withValues(alpha: 0.12)),
                              ),
                              child: Column(
                                children: [
                                  Row(
                                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                    children: [
                                      Text(
                                        'مفاتيحك: $availableKeys / $reqKeys',
                                        style: const TextStyle(color: Color(0xFFFDE68A), fontSize: 12, fontWeight: FontWeight.w800),
                                      ),
                                      Text(
                                        '${(progress * 100).round()}%',
                                        style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w900),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 8),
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(8),
                                    child: LinearProgressIndicator(
                                      value: progress,
                                      minHeight: 8,
                                      backgroundColor: Colors.white12,
                                      valueColor: const AlwaysStoppedAnimation<Color>(Color(0xFFF59E0B)),
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    remaining == 0
                                        ? 'جاهز! اضغط لفتح صندوقك واكتشاف جائزتك'
                                        : 'متبقي لك $remaining مفاتيح لفتح هذا الصندوق',
                                    style: const TextStyle(color: Colors.white70, fontSize: 11),
                                  ),
                                ],
                              ),
                            ),

                            const SizedBox(height: 14),

                            SizedBox(
                              width: double.infinity,
                              child: ElevatedButton.icon(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: canOpen || widget.isGuest
                                      ? const Color(0xFFF59E0B)
                                      : Colors.white12,
                                  foregroundColor: canOpen || widget.isGuest
                                      ? const Color(0xFF21070A)
                                      : Colors.white54,
                                  minimumSize: const Size.fromHeight(48),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                                ),
                                onPressed: _isOpening
                                    ? null
                                    : widget.isGuest
                                        ? () => widget.onRequireAuth?.call()
                                        : canOpen && selectedBox != null
                                            ? () => _handleOpenBox(selectedBox)
                                            : null,
                                icon: Icon(_isOpening ? Icons.auto_awesome_rounded : Icons.lock_open_rounded),
                                label: Text(
                                  _isOpening
                                      ? 'جارٍ فتح الصندوق وكشف الجائزة...'
                                      : widget.isGuest
                                          ? 'سجّل الدخول لفتح صندوقك'
                                          : canOpen
                                              ? 'افتح صندوقك ($reqKeys مفاتيح)'
                                              : '${selectedBox?['cannot_open_reason_ar'] ?? ''}'.isNotEmpty
                                                  ? '${selectedBox?['cannot_open_reason_ar']}'
                                                  : remaining > 0
                                                      ? 'أكمل طلباتك لجمع $remaining مفاتيح'
                                                      : 'هذا الصندوق غير متاح للفتح حاليًا',
                                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 13.5),
                                ),
                              ),
                            ),
                          ],
                        ),
                ),
              ],
            ),
          ),
        ),

        const SizedBox(height: 16),

        // Available boxes list
        if (boxes.isNotEmpty) ...[
          const Text('صناديق اطلبها المتاحة', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
          const SizedBox(height: 8),
          ...boxes.map((bx) {
            final isSel = '${bx['id']}' == '${selectedBox?['id']}';
            final ready = bx['can_open'] == true;
            return InkWell(
              onTap: () => setState(() {
                _selectedBoxId = '${bx['id']}';
                _currentOpenIdemKey = '';
              }),
              borderRadius: BorderRadius.circular(16),
              child: Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: isSel ? const Color(0xFFFFF5F5) : Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: isSel ? const Color(0xFFA92224) : const Color(0xFFE2E8F0)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        gradient: const LinearGradient(colors: [Color(0xFFA92224), Color(0xFFD97706)]),
                      ),
                      child: const Icon(Icons.card_giftcard_rounded, color: Colors.white),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  '${bx['name_ar']}',
                                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 13.5),
                                ),
                              ),
                              if (ready) ...[
                                const SizedBox(width: 6),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFFFEF3C7),
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: const Text(
                                    'جاهز!',
                                    style: TextStyle(color: Color(0xFF92400E), fontSize: 10, fontWeight: FontWeight.w900),
                                  ),
                                ),
                              ],
                            ],
                          ),
                          const SizedBox(height: 3),
                          Text(
                            '🔑 ${bx['required_keys']} مفاتيح • ${((bx['prizes'] as List?) ?? const []).length} جوائز داخل الصندوق',
                            style: const TextStyle(color: Color(0xFF64748B), fontSize: 11.5),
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
    );
  }

  Widget _buildRevealedPrizeView(Map<String, dynamic> open) {
    final rw = open['reward'] is Map ? Map<String, dynamic>.from(open['reward'] as Map) : const <String, dynamic>{};
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 78,
          height: 78,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: const LinearGradient(colors: [Color(0xFFFDE68A), Color(0xFFD97706)]),
            boxShadow: const [BoxShadow(color: Color(0x88F59E0B), blurRadius: 28)],
          ),
          child: const Icon(Icons.emoji_events_rounded, size: 44, color: Color(0xFF21070A)),
        ),
        const SizedBox(height: 12),
        const Text(
          '🎉 مبروك! تم حفظ جائزتك في حسابك',
          style: TextStyle(color: Color(0xFFFDE68A), fontSize: 12, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 4),
        Text(
          '${rw['reward_name_ar'] ?? 'مكافأة اطلبها'}',
          textAlign: TextAlign.center,
          style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w900),
        ),
        const SizedBox(height: 8),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          decoration: BoxDecoration(
            color: const Color(0xFFF59E0B),
            borderRadius: BorderRadius.circular(20),
          ),
          child: Text(
            _rewardBadgeText(rw),
            style: const TextStyle(color: Color(0xFF21070A), fontWeight: FontWeight.w900, fontSize: 12),
          ),
        ),
        if ('${rw['terms_ar'] ?? ''}'.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            '${rw['terms_ar']}',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white70, fontSize: 11.5),
          ),
        ],
        const SizedBox(height: 18),
        Row(
          children: [
            Expanded(
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white38),
                  minimumSize: const Size.fromHeight(44),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                onPressed: () => _acknowledgeAndProceed(false),
                child: const Text('استلام الجائزة', style: TextStyle(fontWeight: FontWeight.w800)),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFFF59E0B),
                  foregroundColor: const Color(0xFF21070A),
                  minimumSize: const Size.fromHeight(44),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                onPressed: () => _acknowledgeAndProceed(true),
                child: const Text('استخدمها الآن', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildMyRewardsTab(List<Map<String, dynamic>> myRewards) {
    if (myRewards.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(32),
        children: const [
          Icon(Icons.confirmation_number_outlined, size: 52, color: Colors.grey),
          SizedBox(height: 10),
          Text(
            'لا توجد مكافآت في حسابك بعد',
            textAlign: TextAlign.center,
            style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15),
          ),
          SizedBox(height: 4),
          Text(
            'اجمع المفاتيح من طلباتك المكتملة وافتح الصناديق للحصول على خصومات وهدايا حقيقية.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Color(0xFF64748B), fontSize: 12),
          ),
        ],
      );
    }

    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: myRewards.length,
      itemBuilder: (_, idx) {
        final rw = myRewards[idx];
        final isAvail = '${rw['status']}' == 'available' && '${rw['approval_status']}' == 'approved';
        return Container(
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: isAvail ? const Color(0xFFFCD34D) : const Color(0xFFE2E8F0)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFF5F5),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      _rewardBadgeText(rw),
                      style: const TextStyle(color: Color(0xFFA92224), fontSize: 10.5, fontWeight: FontWeight.w900),
                    ),
                  ),
                  const Spacer(),
                  Text(
                    isAvail ? 'متاحة' : ('${rw['status']}' == 'used' ? 'مستخدمة' : '${rw['status']}' == 'expired' ? 'منتهية' : '${rw['status']}'),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      color: isAvail ? const Color(0xFF047857) : const Color(0xFF64748B),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text('${rw['reward_name_ar']}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
              if ('${rw['source_type'] ?? ''}' == 'scratch_coupon' &&
                  '${rw['coupon_code'] ?? ''}'.isNotEmpty) ...[
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFBEB),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFFFCD34D)),
                  ),
                  child: Text(
                    '🎟️ ${rw['coupon_code']}',
                    textDirection: TextDirection.ltr,
                    style: const TextStyle(color: Color(0xFF92400E), fontWeight: FontWeight.w900, fontSize: 12.5),
                  ),
                ),
              ],
              if ((rw['min_order_amount'] is num) && (rw['min_order_amount'] as num) > 0) ...[
                const SizedBox(height: 4),
                Text('الحد الأدنى للطلب: ${rw['min_order_amount']} ج.م',
                    style: const TextStyle(color: Color(0xFF64748B), fontSize: 11.5)),
              ],
              if ('${rw['expires_at'] ?? ''}'.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text('تنتهي: ${'${rw['expires_at']}'.substring(0, 10)}',
                    style: const TextStyle(color: Color(0xFF64748B), fontSize: 11.5)),
              ],
              if ('${rw['terms_ar'] ?? ''}'.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text('${rw['terms_ar']}', style: const TextStyle(color: Color(0xFF64748B), fontSize: 11.5)),
              ],
              if (isAvail) ...[
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFFA92224),
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    onPressed: () {
                      Navigator.of(context).pop();
                      widget.onUseRewardNow(rw);
                    },
                    child: const Text('استخدمها الآن في السلة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                  ),
                ),
              ],
            ],
          ),
        );
      },
    );
  }

  Widget _buildKeyHistoryTab(Map<String, dynamic> account, List<Map<String, dynamic>> history) {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Row(
          children: [
            _statCard('المتاحة', '${account['available_keys'] ?? 0}', const Color(0xFFD97706)),
            const SizedBox(width: 8),
            _statCard('المكتسبة', '${account['total_keys_earned'] ?? 0}', const Color(0xFF0F172A)),
            const SizedBox(width: 8),
            _statCard('المستخدمة', '${account['keys_spent'] ?? 0}', const Color(0xFFA92224)),
          ],
        ),
        const SizedBox(height: 14),
        if (history.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Text(
              'لا توجد حركات مفاتيح بعد — أكمل أول طلب لجمع مفاتيحك!',
              textAlign: TextAlign.center,
              style: TextStyle(color: Color(0xFF64748B), fontSize: 12.5),
            ),
          )
        else
          ...history.map((row) {
            final delta = (row['delta_keys'] is num) ? (row['delta_keys'] as num).toInt() : 0;
            return Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${row['note_ar'] ?? row['reason_type']}',
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                    ),
                  ),
                  Text(
                    '${delta >= 0 ? '+$delta' : '$delta'} 🔑',
                    style: TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 13,
                      color: delta >= 0 ? const Color(0xFF047857) : const Color(0xFFD97706),
                    ),
                  ),
                ],
              ),
            );
          }),
      ],
    );
  }

  Widget _statCard(String label, String value, Color color) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFE2E8F0)),
        ),
        child: Column(
          children: [
            Text(label, style: const TextStyle(color: Color(0xFF64748B), fontSize: 11)),
            const SizedBox(height: 4),
            Text(value, style: TextStyle(color: color, fontWeight: FontWeight.w900, fontSize: 18)),
          ],
        ),
      ),
    );
  }
}

class _RewardsSmokeAndGoldPainter extends CustomPainter {
  final double t;
  final double burst;

  _RewardsSmokeAndGoldPainter({required this.t, required this.burst});

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height * 0.44);

    // Volumetric mist / smoke clouds swirling around the chest
    for (int i = 0; i < 3; i++) {
      final phase = (t + i * 0.33) % 1.0;
      final dx = math.sin(phase * math.pi * 2) * 26;
      final dy = -phase * 28;
      final radius = 75.0 + i * 24 + math.sin(phase * math.pi) * 18;
      final paint = Paint()
        ..shader = RadialGradient(
          colors: [
            const Color(0x38FEF3C7).withValues(alpha: 0.22 * math.sin(phase * math.pi)),
            Colors.transparent,
          ],
        ).createShader(Rect.fromCircle(center: center + Offset(dx, dy), radius: radius));
      canvas.drawCircle(center + Offset(dx, dy), radius, paint);
    }

    // Floating golden particles
    final dotPaint = Paint()..color = const Color(0xFFFCD34D);
    for (int i = 0; i < 12; i++) {
      final p = (t + i / 12.0) % 1.0;
      final x = size.width * (0.12 + ((i * 37) % 76) / 100.0);
      final y = size.height * (0.78 - p * 0.58);
      final alpha = math.sin(p * math.pi).clamp(0.0, 1.0);
      dotPaint.color = const Color(0xFFFCD34D).withValues(alpha: alpha * 0.85);
      canvas.drawCircle(Offset(x, y), 2.2 + (i % 3) * 0.9, dotPaint);
    }

    // Golden light burst when opening chest
    if (burst > 0.01) {
      final burstRadius = size.width * (0.18 + burst * 0.68);
      final burstPaint = Paint()
        ..shader = RadialGradient(
          colors: [
            Colors.white.withValues(alpha: (1 - burst) * 0.9),
            const Color(0xFFF59E0B).withValues(alpha: (1 - burst) * 0.65),
            Colors.transparent,
          ],
        ).createShader(Rect.fromCircle(center: center, radius: burstRadius));
      canvas.drawCircle(center, burstRadius, burstPaint);
    }
  }

  @override
  bool shouldRepaint(covariant _RewardsSmokeAndGoldPainter oldDelegate) =>
      oldDelegate.t != t || oldDelegate.burst != burst;
}
