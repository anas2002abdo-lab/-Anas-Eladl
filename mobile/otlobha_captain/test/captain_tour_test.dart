import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_captain/widgets/captain_tour.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('tour steps navigate, skip closes and marks seen', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var closed = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Stack(
            children: [
              const Center(child: Text('الرئيسية')),
              Positioned.fill(
                child: CaptainTourOverlay(
                  steps: const [
                    CaptainTourStep(
                      icon: Icons.play_circle_fill_rounded,
                      title: 'شغّل نفسك متاح',
                      body: 'دوس تشغيل',
                    ),
                    CaptainTourStep(
                      icon: Icons.chat_rounded,
                      title: 'الشات',
                      body: 'كلم العميل',
                    ),
                  ],
                  onClose: () => closed = true,
                ),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('شغّل نفسك متاح'), findsOneWidget);
    expect(find.text('1 / 2'), findsOneWidget);

    await tester.tap(find.text('التالي'));
    await tester.pump();
    expect(find.text('الشات'), findsOneWidget);
    expect(find.text('2 / 2'), findsOneWidget);

    await tester.tap(find.text('رجوع'));
    await tester.pump();
    expect(find.text('شغّل نفسك متاح'), findsOneWidget);

    await tester.tap(find.text('تخطي'));
    await tester.pump();
    expect(closed, isTrue);
    expect(await CaptainTour.hasSeen(), isTrue);
  });
}
