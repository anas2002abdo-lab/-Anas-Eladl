import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_admin/core/admin_theme.dart';
import 'package:otlobha_admin/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('OtlobhaAdminApp renders cleanly in both dark and light themes', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    await AdminThemeController.instance.load();
    await tester.pumpWidget(const OtlobhaAdminApp());
    await tester.pump();
    expect(find.byType(OtlobhaAdminApp), findsOneWidget);

    await AdminThemeController.instance.setDarkMode(false);
    await tester.pump();
    expect(AdminThemeController.instance.themeMode, ThemeMode.light);

    await AdminThemeController.instance.setDarkMode(true);
    await tester.pump();
    expect(AdminThemeController.instance.themeMode, ThemeMode.dark);
  });
}
