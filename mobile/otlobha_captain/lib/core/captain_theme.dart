import 'package:flutter/material.dart';

/// Official Otlobha Captain Visual Identity — extracted from the platform logo
/// (Crimson Red #A92224 + Golden Amber #F5A623 + Clean Off-White Canvas #F5F6FA).
class CaptainBrand {
  static const Color crimson = Color(0xFFA92224);
  static const Color crimsonDark = Color(0xFF86191B);
  static const Color crimsonBright = Color(0xFFC82427);
  static const Color crimsonSoft = Color(0xFFFDF2F2);
  static const Color crimsonBorder = Color(0xFFF7D4D5);

  static const Color gold = Color(0xFFF5A623);
  static const Color goldDark = Color(0xFFD97706);
  static const Color goldSoft = Color(0xFFFFF8EB);

  static const Color onlineGreen = Color(0xFF16A34A);
  static const Color onlineGreenDark = Color(0xFF15803D);
  static const Color onlineGreenSoft = Color(0xFFECFDF5);

  static const Color canvas = Color(0xFFF5F6FA);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color surfaceMuted = Color(0xFFF1F5F9);
  static const Color ink = Color(0xFF1E293B);
  static const Color muted = Color(0xFF64748B);
  static const Color hairline = Color(0xFFE2E8F0);

  static BoxDecoration elevatedCard({
    Color color = surface,
    double radius = 22,
    Color? borderColor,
  }) {
    return BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(radius),
      border: borderColor != null ? Border.all(color: borderColor, width: 1) : null,
      boxShadow: const [
        BoxShadow(
          color: Color(0x120F172A),
          blurRadius: 18,
          offset: Offset(0, 6),
        ),
      ],
    );
  }

  static ThemeData buildTheme() {
    return ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: crimson,
        primary: crimson,
        secondary: gold,
        surface: surface,
      ),
      scaffoldBackgroundColor: canvas,
      appBarTheme: const AppBarTheme(
        backgroundColor: crimson,
        foregroundColor: Colors.white,
        elevation: 0,
        centerTitle: false,
      ),
      cardTheme: CardThemeData(
        color: surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: hairline, width: 0.8),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surfaceMuted,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: hairline),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: hairline),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: crimson, width: 1.5),
        ),
      ),
    );
  }
}
