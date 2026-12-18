import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Animated opening intro for the Otlobha customer app.
///
/// Brand-crimson/amber animated background with floating shapes, the
/// official logo, and copy about ordering in Al-Manzala. Plays for about
/// three seconds, then calls [onFinished] without blocking session restore.
class OtlobhaSplashScreen extends StatefulWidget {
  final VoidCallback onFinished;

  const OtlobhaSplashScreen({
    super.key,
    required this.onFinished,
  });

  @override
  State<OtlobhaSplashScreen> createState() => _OtlobhaSplashScreenState();
}

class _OtlobhaSplashScreenState extends State<OtlobhaSplashScreen>
    with SingleTickerProviderStateMixin {
  static const Color _brandCrimson = Color(0xFFA92224);
  static const Color _brandDeep = Color(0xFF6E1216);
  static const Color _brandAmber = Color(0xFFF5A623);
  static const Color _cream = Color(0xFFFFF7EC);

  late final AnimationController _controller;
  bool _didNotifyFinished = false;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 3000),
    );
    _controller.addStatusListener((status) {
      if (status == AnimationStatus.completed) {
        _notifyFinished();
      }
    });
    _controller.forward();
  }

  void _notifyFinished() {
    if (_didNotifyFinished) return;
    _didNotifyFinished = true;
    widget.onFinished();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  double _interval(double begin, double end, Curve curve) {
    final animation = CurvedAnimation(
      parent: _controller,
      curve: Interval(begin, end, curve: curve),
    );
    return animation.value;
  }

  Widget _bubble(double size, double left, double top, double phase) {
    final drift = math.sin((_controller.value * math.pi * 2) + phase) * 14;
    return Positioned(
      left: left,
      top: top + drift,
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: Colors.white.withValues(alpha: 0.10),
          border: Border.all(color: Colors.white.withValues(alpha: 0.16)),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Material(
        color: _brandCrimson,
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, child) {
            final t = _controller.value;
            final logoOpacity = _interval(0.05, 0.35, Curves.easeOut);
            final logoScale = 0.72 + (0.28 * _interval(0.05, 0.45, Curves.easeOutBack));
            final titleOpacity = _interval(0.30, 0.55, Curves.easeOut);
            final titleOffset = 24 * (1 - _interval(0.30, 0.60, Curves.easeOutCubic));
            final taglineOpacity = _interval(0.48, 0.72, Curves.easeOut);
            final exitOpacity = 1 - _interval(0.88, 1.0, Curves.easeIn);
            final size = MediaQuery.sizeOf(context);
            return Opacity(
              opacity: exitOpacity.clamp(0.0, 1.0),
              child: Container(
                width: double.infinity,
                height: double.infinity,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment(-1 + (t * 0.6), -1),
                    end: Alignment(1, 1 - (t * 0.4)),
                    colors: const [_brandDeep, _brandCrimson, _brandAmber],
                    stops: const [0.0, 0.55, 1.0],
                  ),
                ),
                child: Stack(
                  children: [
                    _bubble(190, -70, -40, 0),
                    _bubble(120, size.width - 70, 90, 1.4),
                    _bubble(86, 34, size.height * 0.62, 2.6),
                    _bubble(150, size.width - 110, size.height * 0.74, 4.0),
                    Positioned(
                      left: -40 + (t * 60),
                      bottom: 120,
                      child: Container(
                        width: size.width * 0.72,
                        height: 3,
                        color: Colors.white.withValues(alpha: 0.22),
                      ),
                    ),
                    Center(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 32),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Opacity(
                              opacity: logoOpacity.clamp(0.0, 1.0),
                              child: Transform.scale(
                                scale: logoScale,
                                child: Container(
                                  width: 168,
                                  height: 168,
                                  padding: const EdgeInsets.all(14),
                                  decoration: BoxDecoration(
                                    color: _cream,
                                    borderRadius: BorderRadius.circular(40),
                                    boxShadow: [
                                      BoxShadow(
                                        color: Colors.black.withValues(alpha: 0.22),
                                        blurRadius: 28,
                                        offset: const Offset(0, 14),
                                      ),
                                    ],
                                  ),
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(28),
                                    child: Image.asset(
                                      'assets/images/otlobha_logo.jpg',
                                      fit: BoxFit.cover,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 28),
                            Opacity(
                              opacity: titleOpacity.clamp(0.0, 1.0),
                              child: Transform.translate(
                                offset: Offset(0, titleOffset),
                                child: const Text(
                                  'اطلبها',
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 44,
                                    fontWeight: FontWeight.w900,
                                    height: 1.1,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 12),
                            Opacity(
                              opacity: taglineOpacity.clamp(0.0, 1.0),
                              child: const Text(
                                'طلبك من قلب المنزلة… يوصل لباب بيتك',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  color: _cream,
                                  fontSize: 19,
                                  fontWeight: FontWeight.w700,
                                  height: 1.5,
                                ),
                              ),
                            ),
                            const SizedBox(height: 8),
                            Opacity(
                              opacity: taglineOpacity.clamp(0.0, 1.0),
                              child: Text(
                                'أكل ومشتريات وخدمات أهل المنزلة في مكان واحد',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  color: Colors.white.withValues(alpha: 0.88),
                                  fontSize: 14.5,
                                  fontWeight: FontWeight.w500,
                                  height: 1.5,
                                ),
                              ),
                            ),
                            const SizedBox(height: 34),
                            SizedBox(
                              width: 150,
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(99),
                                child: LinearProgressIndicator(
                                  value: t.clamp(0.0, 1.0),
                                  minHeight: 5,
                                  backgroundColor: Colors.white.withValues(alpha: 0.28),
                                  valueColor: const AlwaysStoppedAnimation<Color>(_cream),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}
