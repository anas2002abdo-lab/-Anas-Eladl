import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';

/// «كوبون الخدش» tab inside «افتحها»: spend keys, scratch the card with a
/// finger, and finds the coupon itself underneath: the gift is added to
/// the customer's rewards as a one-time code he may use himself or share
/// with a friend (whoever redeems it first uses it).
class ScratchCouponTab extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final bool isGuest;
  final VoidCallback? onRequireAuth;
  final VoidCallback? onKeysChanged;

  const ScratchCouponTab({
    super.key,
    required this.api,
    this.isGuest = false,
    this.onRequireAuth,
    this.onKeysChanged,
  });

  @override
  State<ScratchCouponTab> createState() => _ScratchCouponTabState();
}

class _ScratchCouponTabState extends State<ScratchCouponTab> {
  bool _loading = true;
  bool _busy = false;
  String? _error;
  Map<String, dynamic> _data = const {};
  Map<String, dynamic>? _activeCard; // issued, waiting to be scratched
  Map<String, dynamic>? _revealedCard;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.getMyScratchCoupons();
      if (!mounted) return;
      final cards = ((res['cards'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final pending = cards.where((c) => '${c['status']}' == 'issued').toList();
      setState(() {
        _data = res;
        _activeCard = pending.isNotEmpty ? pending.first : null;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _issue() async {
    if (widget.isGuest) {
      widget.onRequireAuth?.call();
      return;
    }
    if (_busy) return;
    HapticFeedback.mediumImpact();
    setState(() {
      _busy = true;
      _error = null;
      _revealedCard = null;
    });
    try {
      final res = await widget.api.issueScratchCoupon();
      if (!mounted) return;
      setState(() {
        _activeCard = res['card'] is Map
            ? Map<String, dynamic>.from(res['card'] as Map)
            : null;
        _busy = false;
      });
      widget.onKeysChanged?.call();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _busy = false;
      });
    }
  }

  Future<void> _reveal() async {
    final card = _activeCard;
    if (card == null || _busy) return;
    setState(() => _busy = true);
    try {
      final res = await widget.api.revealScratchCoupon('${card['id']}');
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      setState(() {
        _revealedCard = res['card'] is Map
            ? Map<String, dynamic>.from(res['card'] as Map)
            : null;
        _activeCard = null;
        _busy = false;
      });
      widget.onKeysChanged?.call();
      await _load();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _busy = false;
      });
    }
  }

  Future<void> _shareGift(BuildContext context, Map<String, dynamic> prize) async {
    final code = '${prize['coupon_code'] ?? ''}';
    final text = '🎁 هدية من اطلبها: ${_prizeText(prize)}\n'
        'استخدم رمز الهدية ده وانت بتأكد طلبك: $code\n'
        'الرمز بيشتغل مرة واحدة بس، فاستخدمه قبل ما حد تاني يسبقك!';
    await Clipboard.setData(ClipboardData(text: text));
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اتنسخت رسالة الهدية، ابعتها لصاحبك في أي مكان')),
      );
    }
  }

  String _prizeText(Map<String, dynamic> prize) {
    final name = '${prize['name_ar'] ?? ''}'.trim();
    if (name.isNotEmpty) return name;
    final val = prize['discount_value'] is num ? (prize['discount_value'] as num).toDouble() : 0;
    return '${prize['discount_type']}' == 'percentage'
        ? 'خصم ${val.toStringAsFixed(0)}%'
        : 'خصم ${val.toStringAsFixed(0)} ج.م';
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator(color: Color(0xFFA92224)));
    }
    final enabled = _data['enabled'] == true;
    final keysPerCard = _data['keys_per_card'] is num ? (_data['keys_per_card'] as num).toInt() : 1;
    final availableKeys = _data['available_keys'] is num ? (_data['available_keys'] as num).toInt() : 0;
    final cardsToday = _data['cards_today'] is num ? (_data['cards_today'] as num).toInt() : 0;
    final dailyLimit = _data['max_cards_per_customer_per_day'] is num
        ? (_data['max_cards_per_customer_per_day'] as num).toInt()
        : 0;
    final validityDays = _data['validity_days'] is num ? (_data['validity_days'] as num).toInt() : 14;
    final possiblePrizes = ((_data['possible_prizes'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final cards = ((_data['cards'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .where((c) => '${c['status']}' == 'scratched')
        .toList();

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            gradient: const LinearGradient(
              colors: [Color(0xFFA92224), Color(0xFFD97706)],
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
            ),
          ),
          child: Column(
            children: [
              const Icon(Icons.confirmation_number_rounded, color: Colors.white, size: 40),
              const SizedBox(height: 8),
              const Text(
                'كوبون الخدش 🎟️',
                style: TextStyle(color: Colors.white, fontSize: 19, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 6),
              Text(
                'اخدش بإصبعك وهتلاقي الكوبون نفسه تحت الخدش، والهدية هتتضاف لمكافآتك. استخدم رمزها بنفسك أو ابعته لحد من أصحابك.',
                textAlign: TextAlign.center,
                style: TextStyle(color: Colors.white.withValues(alpha: 0.92), fontSize: 12.5, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: [
                  _chip(Icons.vpn_key_rounded, 'الكوبون بـ $keysPerCard ${keysPerCard == 1 ? 'مفتاح' : 'مفاتيح'}'),
                  _chip(Icons.account_balance_wallet_rounded, 'معاك $availableKeys مفتاح'),
                  if (dailyLimit > 0) _chip(Icons.today_rounded, 'النهاردة $cardsToday من $dailyLimit'),
                  _chip(Icons.schedule_rounded, 'صلاحية $validityDays يوم'),
                ],
              ),
            ],
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF1F2),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFFECDD3)),
            ),
            child: Text(_error!, style: const TextStyle(color: Color(0xFF9F1239), fontSize: 12.5, fontWeight: FontWeight.w800)),
          ),
        ],
        const SizedBox(height: 16),
        if (!enabled)
          const _InfoCard(text: 'كوبون الخدش متوقف حاليًا، تابعنا قريب.')
        else if (_revealedCard != null)
          _buildRevealedCard(_revealedCard!)
        else if (_activeCard != null)
          _ScratchSurface(onScratchedEnough: _reveal, busy: _busy)
        else
          ElevatedButton.icon(
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFA92224),
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(vertical: 16),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            ),
            onPressed: _busy ? null : _issue,
            icon: const Icon(Icons.vpn_key_rounded),
            label: Text(
              widget.isGuest ? 'سجل دخولك واخدش' : 'خد كوبون واخدش بـ $keysPerCard ${keysPerCard == 1 ? 'مفتاح' : 'مفاتيح'}',
              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15),
            ),
          ),
        if (possiblePrizes.isNotEmpty) ...[
          const SizedBox(height: 18),
          const Text('جوائز ممكن تكسبها', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final p in possiblePrizes)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFBEB),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFFFDE68A)),
                  ),
                  child: Text(
                    '${p['name_ar'] ?? ''}${(p['min_order_amount'] is num && (p['min_order_amount'] as num) > 0) ? ' (طلب فوق ${(p['min_order_amount'] as num).toStringAsFixed(0)} ج.م)' : ''}',
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: Color(0xFF92400E)),
                  ),
                ),
            ],
          ),
        ],
        if (cards.isNotEmpty) ...[
          const SizedBox(height: 18),
          const Text('هدايا الخدش في مكافآتي', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          const SizedBox(height: 8),
          for (final card in cards) _buildMyCard(card),
        ],
      ],
    );
  }

  Widget _chip(IconData icon, String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: Colors.white.withValues(alpha: 0.4)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: Colors.white),
          const SizedBox(width: 4),
          Text(label, style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.w800)),
        ],
      ),
    );
  }

  Widget _buildRevealedCard(Map<String, dynamic> card) {
    final prize = card['prize'] is Map ? Map<String, dynamic>.from(card['prize'] as Map) : const <String, dynamic>{};
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: const Color(0xFFF59E0B), width: 1.5),
      ),
      child: Column(
        children: [
          const Text('🎉 مبروك! جائزتك', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: Color(0xFF92400E))),
          const SizedBox(height: 8),
          Text(_prizeText(prize), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, color: Color(0xFFA92224))),
          const SizedBox(height: 12),
          _CouponCodeBox(code: '${prize['coupon_code'] ?? ''}'),
          const SizedBox(height: 8),
          const Text(
            'الهدية اتضافت لمكافآتك. استخدم رمز الهدية بنفسك وانت بتأكد طلبك، أو ابعته لصاحبك يستخدمه — الرمز بيشتغل مرة واحدة بس.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF78716C)),
          ),
          const SizedBox(height: 14),
          if (prize['shareable'] != false)
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFFA92224),
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
              ),
              onPressed: () => _shareGift(context, prize),
              icon: const Icon(Icons.card_giftcard_rounded, size: 18),
              label: const Text('ابعت الهدية لصاحبك 🎁', style: TextStyle(fontWeight: FontWeight.w900)),
            ),
          const SizedBox(height: 10),
          OutlinedButton(
            onPressed: () => setState(() => _revealedCard = null),
            child: const Text('تمام', style: TextStyle(fontWeight: FontWeight.w900)),
          ),
        ],
      ),
    );
  }

  Widget _buildMyCard(Map<String, dynamic> card) {
    final prize = card['prize'] is Map ? Map<String, dynamic>.from(card['prize'] as Map) : const <String, dynamic>{};
    final used = prize['coupon_used'] == true;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Row(
        children: [
          Icon(
            used ? Icons.check_circle_rounded : Icons.confirmation_number_rounded,
            color: used ? const Color(0xFF94A3B8) : const Color(0xFFA92224),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_prizeText(prize), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
                Text(
                  used ? 'الكوبون اتستخدم' : 'الكود: ${prize['coupon_code'] ?? ''}',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF64748B)),
                ),
              ],
            ),
          ),
          if (!used && prize['shareable'] != false)
            IconButton(
              icon: const Icon(Icons.card_giftcard_rounded, size: 19, color: Color(0xFFA92224)),
              tooltip: 'ابعت الهدية لصاحبك',
              onPressed: () => _shareGift(context, prize),
            ),
          if (!used)
            IconButton(
              icon: const Icon(Icons.copy_rounded, size: 19),
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: '${prize['coupon_code'] ?? ''}'));
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('اتنسخ كود الكوبون')),
                  );
                }
              },
            ),
        ],
      ),
    );
  }
}

class _InfoCard extends StatelessWidget {
  final String text;
  const _InfoCard({required this.text});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Text(text, textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800)),
    );
  }
}

class _CouponCodeBox extends StatelessWidget {
  final String code;
  const _CouponCodeBox({required this.code});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () async {
        await Clipboard.setData(ClipboardData(text: code));
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('اتنسخ كود الكوبون')),
          );
        }
      },
      borderRadius: BorderRadius.circular(14),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFF59E0B), style: BorderStyle.solid),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(code, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900, letterSpacing: 1.2)),
            const SizedBox(width: 8),
            const Icon(Icons.copy_rounded, size: 18, color: Color(0xFFD97706)),
          ],
        ),
      ),
    );
  }
}

/// Finger-scratch surface: erase the golden coating; at ~45% erased the
/// prize reveal is requested from the server.
class _ScratchSurface extends StatefulWidget {
  final VoidCallback onScratchedEnough;
  final bool busy;
  const _ScratchSurface({required this.onScratchedEnough, required this.busy});

  @override
  State<_ScratchSurface> createState() => _ScratchSurfaceState();
}

class _ScratchSurfaceState extends State<_ScratchSurface> {
  final List<Offset> _points = [];
  bool _fired = false;
  static const double _brush = 34;

  void _addPoint(Offset point, Size size) {
    setState(() => _points.add(point));
    if (_fired) return;
    // Rough erased-area estimate: unique grid cells touched by the brush.
    const cell = 22.0;
    final cells = <String>{};
    for (final p in _points) {
      for (var dx = -_brush; dx <= _brush; dx += cell) {
        for (var dy = -_brush; dy <= _brush; dy += cell) {
          final x = p.dx + dx;
          final y = p.dy + dy;
          if (x < 0 || y < 0 || x > size.width || y > size.height) continue;
          cells.add('${(x / cell).floor()}:${(y / cell).floor()}');
        }
      }
    }
    final totalCells = (size.width / cell).ceil() * (size.height / cell).ceil();
    if (totalCells > 0 && cells.length / totalCells >= 0.45) {
      _fired = true;
      HapticFeedback.heavyImpact();
      widget.onScratchedEnough();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const Text(
          'اخدش هنا بإصبعك 👆',
          style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: Color(0xFFA92224)),
        ),
        const SizedBox(height: 10),
        LayoutBuilder(
          builder: (context, constraints) {
            final size = Size(constraints.maxWidth, 190);
            return GestureDetector(
              onPanStart: (d) => _addPoint(d.localPosition, size),
              onPanUpdate: (d) => _addPoint(d.localPosition, size),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(24),
                child: SizedBox(
                  width: size.width,
                  height: size.height,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      Container(
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFBEB),
                          border: Border.all(color: const Color(0xFFF59E0B), width: 3),
                          borderRadius: BorderRadius.circular(24),
                        ),
                        child: const Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text('🎟️', style: TextStyle(fontSize: 44)),
                              SizedBox(height: 6),
                              Text(
                                'الكوبون تحت الخدش',
                                style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: Color(0xFF92400E)),
                              ),
                              Text(
                                'اخدش عشان يظهر رمز الهدية',
                                style: TextStyle(fontWeight: FontWeight.w700, fontSize: 11.5, color: Color(0xFF78716C)),
                              ),
                            ],
                          ),
                        ),
                      ),
                      CustomPaint(painter: _ScratchCoatingPainter(points: _points, brush: _brush)),
                      if (widget.busy)
                        Container(
                          color: Colors.white.withValues(alpha: 0.55),
                          child: const Center(
                            child: CircularProgressIndicator(color: Color(0xFFA92224)),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            );
          },
        ),
      ],
    );
  }
}

class _ScratchCoatingPainter extends CustomPainter {
  final List<Offset> points;
  final double brush;
  const _ScratchCoatingPainter({required this.points, required this.brush});

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.saveLayer(rect, Paint());
    final coating = Paint()
      ..shader = const LinearGradient(
        colors: [Color(0xFFF59E0B), Color(0xFFD97706), Color(0xFFFBBF24)],
        begin: Alignment.topRight,
        end: Alignment.bottomLeft,
      ).createShader(rect);
    canvas.drawRect(rect, coating);

    // Sparkle dots on the coating.
    final dot = Paint()..color = Colors.white.withValues(alpha: 0.35);
    final rng = math.Random(7);
    for (var i = 0; i < 90; i++) {
      canvas.drawCircle(
        Offset(rng.nextDouble() * size.width, rng.nextDouble() * size.height),
        1.6,
        dot,
      );
    }

    final textPainter = TextPainter(
      text: const TextSpan(
        text: 'اخدش واكسب 🎟️',
        style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w900),
      ),
      textDirection: TextDirection.rtl,
    )..layout(maxWidth: size.width);
    textPainter.paint(
      canvas,
      Offset((size.width - textPainter.width) / 2, (size.height - textPainter.height) / 2),
    );

    // Erase where the finger scratched.
    final eraser = Paint()
      ..blendMode = BlendMode.clear
      ..style = PaintingStyle.fill;
    for (final p in points) {
      canvas.drawCircle(p, brush, eraser);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _ScratchCoatingPainter oldDelegate) =>
      oldDelegate.points.length != points.length;
}
