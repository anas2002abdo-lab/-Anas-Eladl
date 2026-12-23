import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_admin/core/admin_theme.dart';
import 'package:otlobha_admin/screens/alerts_center_screen.dart';

void main() {
  test('brand palette is platform red and yellow', () {
    expect(AdminPalette.brandRed.toARGB32(), 0xFFD92323);
    expect(AdminPalette.brandYellow.toARGB32(), 0xFFFFC400);
    expect(buildAdminDarkTheme().brightness.name, 'dark');
    expect(buildAdminLightTheme().brightness.name, 'light');
  });

  test('notifications classify into urgent operations finance system', () {
    expect(adminNotificationCategory({'title_ar': 'طلب عاجل بدون كابتن'}), 'urgent');
    expect(adminNotificationCategory({'title_ar': 'تسوية محفظة كابتن'}), 'finance');
    expect(adminNotificationCategory({'title_ar': 'مزامنة قاعدة البيانات'}), 'system');
    expect(adminNotificationCategory({'title_ar': 'طلب نقل جديد'}), 'operations');
  });

  test('duplicate notifications are removed', () {
    final items = [
      {'id': '1', 'title_ar': 'أ'},
      {'id': '1', 'title_ar': 'أ'},
      {'id': '2', 'title_ar': 'ب'},
    ];
    expect(dedupeAdminNotifications(items).length, 2);
  });
}
