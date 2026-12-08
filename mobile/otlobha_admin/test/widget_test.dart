import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_admin/main.dart';

void main() {
  testWidgets('OtlobhaAdminApp renders loading or login shell without crashing', (WidgetTester tester) async {
    await tester.pumpWidget(const OtlobhaAdminApp());
    await tester.pump();
    expect(find.byType(OtlobhaAdminApp), findsOneWidget);
  });
}
