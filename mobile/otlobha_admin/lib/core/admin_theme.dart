import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

class AdminThemeController extends ChangeNotifier {
  AdminThemeController._();
  static final AdminThemeController instance = AdminThemeController._();

  static const String _prefDarkModeKey = 'otlobha_admin_dark_mode_v1';

  ThemeMode _themeMode = ThemeMode.dark;
  bool _loaded = false;

  ThemeMode get themeMode => _themeMode;
  bool get isDark => _themeMode == ThemeMode.dark;

  Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final savedDark = prefs.getBool(_prefDarkModeKey);
      _themeMode = (savedDark ?? true) ? ThemeMode.dark : ThemeMode.light;
      notifyListeners();
    } catch (_) {
      _themeMode = ThemeMode.dark;
    }
  }

  Future<void> setDarkMode(bool dark) async {
    final next = dark ? ThemeMode.dark : ThemeMode.light;
    if (_themeMode == next) return;
    _themeMode = next;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefDarkModeKey, dark);
    } catch (_) {}
  }

  Future<void> toggle() => setDarkMode(!isDark);
}

class AdminPalette {
  final bool isDark;
  final Color bg;
  final Color surface;
  final Color surfaceAlt;
  final Color surfaceElevated;
  final Color border;
  final Color ink;
  final Color muted;
  final Color chipBg;
  final Color navBg;

  static const Color navyDeep = Color(0xFF090D22);
  static const Color navyCard = Color(0xFF131938);
  static const Color navyAlt = Color(0xFF1B234A);
  static const Color purple = Color(0xFF7C3AED);
  static const Color purpleBright = Color(0xFF9333EA);
  static const Color purpleGlow = Color(0xFFA855F7);
  static const Color orange = Color(0xFFF97316);
  static const Color orangeDeep = Color(0xFFEA580C);
  static const Color blue = Color(0xFF2563EB);
  static const Color blueSky = Color(0xFF38BDF8);
  static const Color emerald = Color(0xFF10B981);
  static const Color emeraldDeep = Color(0xFF059669);
  static const Color danger = Color(0xFFEF4444);
  static const Color warning = Color(0xFFF59E0B);

  const AdminPalette({
    required this.isDark,
    required this.bg,
    required this.surface,
    required this.surfaceAlt,
    required this.surfaceElevated,
    required this.border,
    required this.ink,
    required this.muted,
    required this.chipBg,
    required this.navBg,
  });

  static const AdminPalette dark = AdminPalette(
    isDark: true,
    bg: Color(0xFF090D22),
    surface: Color(0xFF131938),
    surfaceAlt: Color(0xFF1A224B),
    surfaceElevated: Color(0xFF202A5A),
    border: Color(0xFF2A356E),
    ink: Color(0xFFF8FAFC),
    muted: Color(0xFF94A3B8),
    chipBg: Color(0xFF1C2552),
    navBg: Color(0xFF0D122C),
  );

  static const AdminPalette light = AdminPalette(
    isDark: false,
    bg: Color(0xFFF3F5FC),
    surface: Color(0xFFFFFFFF),
    surfaceAlt: Color(0xFFEEF2FF),
    surfaceElevated: Color(0xFFF8FAFF),
    border: Color(0xFFDCE3F2),
    ink: Color(0xFF0F172A),
    muted: Color(0xFF64748B),
    chipBg: Color(0xFFE8EDFA),
    navBg: Color(0xFFFFFFFF),
  );

  static AdminPalette of(BuildContext context) {
    return Theme.of(context).brightness == Brightness.dark ? dark : light;
  }
}

ThemeData buildAdminDarkTheme() {
  const p = AdminPalette.dark;
  const scheme = ColorScheme.dark(
    primary: AdminPalette.purpleBright,
    onPrimary: Colors.white,
    secondary: AdminPalette.orange,
    onSecondary: Colors.white,
    surface: Color(0xFF131938),
    onSurface: Color(0xFFF8FAFC),
    error: AdminPalette.danger,
    onError: Colors.white,
  );

  return ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    colorScheme: scheme,
    scaffoldBackgroundColor: p.bg,
    canvasColor: p.surface,
    dividerColor: p.border,
    appBarTheme: AppBarTheme(
      backgroundColor: p.bg,
      foregroundColor: p.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      surfaceTintColor: Colors.transparent,
      centerTitle: true,
    ),
    drawerTheme: DrawerThemeData(
      backgroundColor: p.navBg,
      surfaceTintColor: Colors.transparent,
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: p.surface,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: p.surfaceAlt,
      hintStyle: TextStyle(color: p.muted, fontSize: 13),
      labelStyle: TextStyle(color: p.muted, fontSize: 13),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: AdminPalette.purpleGlow, width: 1.6),
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: p.surfaceAlt,
      selectedColor: AdminPalette.purple,
      labelStyle: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w700),
      side: BorderSide(color: p.border),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}

ThemeData buildAdminLightTheme() {
  const p = AdminPalette.light;
  const scheme = ColorScheme.light(
    primary: AdminPalette.purple,
    onPrimary: Colors.white,
    secondary: AdminPalette.orange,
    onSecondary: Colors.white,
    surface: Color(0xFFFFFFFF),
    onSurface: Color(0xFF0F172A),
    error: AdminPalette.danger,
    onError: Colors.white,
  );

  return ThemeData(
    useMaterial3: true,
    brightness: Brightness.light,
    colorScheme: scheme,
    scaffoldBackgroundColor: p.bg,
    canvasColor: p.surface,
    dividerColor: p.border,
    appBarTheme: AppBarTheme(
      backgroundColor: p.surface,
      foregroundColor: p.ink,
      elevation: 0,
      scrolledUnderElevation: 1,
      surfaceTintColor: Colors.transparent,
      centerTitle: true,
    ),
    drawerTheme: DrawerThemeData(
      backgroundColor: p.surface,
      surfaceTintColor: Colors.transparent,
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: p.surface,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: p.surfaceAlt,
      hintStyle: TextStyle(color: p.muted, fontSize: 13),
      labelStyle: TextStyle(color: p.muted, fontSize: 13),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: AdminPalette.purple, width: 1.6),
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: p.surfaceAlt,
      selectedColor: AdminPalette.purple,
      labelStyle: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w700),
      side: BorderSide(color: p.border),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}
