import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_admin/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('OtlobhaAdminApp renders loading or login shell without crashing', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    await tester.pumpWidget(const OtlobhaAdminApp());
    await tester.pump();
    expect(find.byType(OtlobhaAdminApp), findsOneWidget);
  });
}
