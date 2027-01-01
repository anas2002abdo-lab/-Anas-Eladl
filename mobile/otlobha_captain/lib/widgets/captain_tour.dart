import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/captain_theme.dart';

/// جولة شرح تعريفية للكابتن: الشاشة تضلّم والجزء المقصود ينوّر،
/// وكارت شرح صغير فيه التالي/رجوع وعدّاد خطوات. طبقة شرح بس،
/// ما بتغيّرش أي منطق تشغيل.
class CaptainTourStep {
  final GlobalKey? targetKey;
  final IconData icon;
  final String title;
  final String body;

  const CaptainTourStep({
    this.targetKey,
    required this.icon,
    required this.title,
    required this.body,
  });
}

class CaptainTour {
  static const String _seenKey = 'captain_tour_seen_v1';

  static Future<bool> hasSeen() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(_seenKey) ?? false;
    } catch (_) {
      return true; // لو التخزين وقع ما نعطّلش الكابتن بجولة كل مرة
    }
  }

  static Future<void> markSeen() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_seenKey, true);
    } catch (_) {}
  }
}

class CaptainTourOverlay extends StatefulWidget {
  final List<CaptainTourStep> steps;
  final VoidCallback onClose;

  const CaptainTourOverlay({
    super.key,
    required this.steps,
    required this.onClose,
  });

  @override
  State<CaptainTourOverlay> createState() => _CaptainTourOverlayState();
}

class _CaptainTourOverlayState extends State<CaptainTourOverlay> {
  int _index = 0;
  Rect? _hole;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _measure());
  }

  void _measure() {
    if (!mounted) return;
    final key = widget.steps[_index].targetKey;
    Rect? rect;
    final ctx = key?.currentContext;
    if (ctx != null) {
      final box = ctx.findRenderObject() as RenderBox?;
      if (box != null && box.hasSize) {
        final offset = box.localToGlobal(Offset.zero);
        rect = (offset & box.size).inflate(6);
      }
    }
    setState(() => _hole = rect);
  }

  void _go(int next) {
    if (next < 0 || next >= widget.steps.length) return;
    setState(() {
      _index = next;
      _hole = null;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => _measure());
  }

  Future<void> _finish() async {
    await CaptainTour.markSeen();
    widget.onClose();
  }

  @override
  Widget build(BuildContext context) {
    final step = widget.steps[_index];
    final total = widget.steps.length;
    final isLast = _index == total - 1;
    final size = MediaQuery.of(context).size;
    final hole = _hole;
    // الكارت تحت الجزء المنوّر لو فيه مكان، وإلا فوقه، وإلا تحت الشاشة.
    final cardBelow = hole == null || hole.bottom < size.height * 0.55;

    return Material(
      color: Colors.transparent,
      child: Stack(
        children: [
          // التضليم مع فتحة نور على الجزء المقصود
          Positioned.fill(
            child: GestureDetector(
              onTap: () {}, // ابتلع اللمس عشان ما يدوسش على اللي تحت
              child: CustomPaint(
                painter: _DimPainter(hole: hole),
                size: size,
              ),
            ),
          ),
          if (hole != null)
            Positioned.fromRect(
              rect: hole,
              child: IgnorePointer(
                child: Container(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: CaptainBrand.gold, width: 3),
                  ),
                ),
              ),
            ),
          // كارت الشرح
          Positioned(
            left: 16,
            right: 16,
            top: cardBelow
                ? (hole != null ? hole.bottom + 14 : null)
                : null,
            bottom: cardBelow
                ? (hole != null ? null : 110)
                : (size.height - (hole?.top ?? size.height) + 14),
            child: Container(
              padding: const EdgeInsets.fromLTRB(18, 16, 18, 14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(22),
                boxShadow: const [
                  BoxShadow(color: Color(0x40000000), blurRadius: 24, offset: Offset(0, 8)),
                ],
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Container(
                        width: 42,
                        height: 42,
                        decoration: const BoxDecoration(
                          color: CaptainBrand.crimson,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(step.icon, color: CaptainBrand.gold, size: 22),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          step.title,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w900,
                            color: CaptainBrand.ink,
                          ),
                        ),
                      ),
                      IconButton(
                        onPressed: _finish,
                        icon: const Icon(Icons.close_rounded, color: CaptainBrand.muted),
                        tooltip: 'إغلاق الشرح',
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    step.body,
                    style: const TextStyle(
                      fontSize: 14,
                      height: 1.55,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF334155),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      // عدّاد الخطوات ونقط التقدم
                      Text(
                        '${_index + 1} / $total',
                        style: const TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w900,
                          color: CaptainBrand.crimson,
                        ),
                      ),
                      const SizedBox(width: 10),
                      ...List.generate(total, (i) {
                        final active = i == _index;
                        return AnimatedContainer(
                          duration: const Duration(milliseconds: 200),
                          margin: const EdgeInsetsDirectional.only(end: 5),
                          width: active ? 18 : 7,
                          height: 7,
                          decoration: BoxDecoration(
                            color: active ? CaptainBrand.crimson : CaptainBrand.hairline,
                            borderRadius: BorderRadius.circular(4),
                          ),
                        );
                      }),
                      const Spacer(),
                      TextButton(
                        onPressed: _finish,
                        child: const Text(
                          'تخطي',
                          style: TextStyle(fontWeight: FontWeight.w800, color: CaptainBrand.muted),
                        ),
                      ),
                      if (_index > 0)
                        TextButton(
                          onPressed: () => _go(_index - 1),
                          child: const Text(
                            'رجوع',
                            style: TextStyle(fontWeight: FontWeight.w800, color: CaptainBrand.ink),
                          ),
                        ),
                      const SizedBox(width: 4),
                      ElevatedButton(
                        onPressed: isLast ? _finish : () => _go(_index + 1),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: CaptainBrand.crimson,
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                          padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 12),
                        ),
                        child: Text(
                          isLast ? 'تمام، يلا نشتغل' : 'التالي',
                          style: const TextStyle(fontWeight: FontWeight.w900),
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
    );
  }
}

class _DimPainter extends CustomPainter {
  final Rect? hole;
  const _DimPainter({this.hole});

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = const Color(0xB3000000);
    final full = Path()..addRect(Offset.zero & size);
    if (hole == null) {
      canvas.drawPath(full, paint);
      return;
    }
    final cut = Path()
      ..addRRect(RRect.fromRectAndRadius(hole!, const Radius.circular(20)));
    canvas.drawPath(
      Path.combine(PathOperation.difference, full, cut),
      paint,
    );
  }

  @override
  bool shouldRepaint(_DimPainter old) => old.hole != hole;
}
