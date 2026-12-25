import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_customer/core/api_client.dart';
import 'package:otlobha_customer/screens/home_screen.dart';

Widget _home({
  String selectedStripSectionId = 'sections',
  bool Function(String)? onSelectStripSection,
  Widget? inlineSection,
}) {
  return MaterialApp(
    home: Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
          body: HomeScreen(
        api: OtlobhaCustomerApi(),
        bootstrap: const {},
        selectedZoneId: 'zn_city_center',
        onChangeZone: (_) {},
        cart: const {},
        cartProductsCache: const {},
        storefrontFilter: 'for_you',
        selectedCategoryId: '',
        selectedCategoryName: '',
        selectedBrand: '',
        selectedMerchantId: '',
        selectedMerchantName: '',
        onChangeFilter: (_) {},
        onSelectCategory: (_, __) {},
        onSelectBrand: (_) {},
        onSelectMerchant: (_, __) {},
        onClearAllFilters: () {},
        onCategoriesLoaded: (_) {},
        onOpenSearch: () {},
        onAddProduct: (_, __) {},
        onOpenCart: () {},
        onOpenFreeOrderCart: () {},
        onOpenService: (_) {},
        onOpenOffers: () {},
        onRateCaptain: (_) {},
        rewardsConfig: const {
          'enabled': true,
          'show_on_home': true,
          'system_name_ar': 'افتحها من اطلبها',
        },
        selectedStripSectionId: selectedStripSectionId,
        onSelectStripSection: onSelectStripSection,
        inlineSection: inlineSection,
      )),
    ),
  );
}

void main() {
  testWidgets('الأقسام first in two-half strip, sibha beads below it', (tester) async {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_home());
    await tester.pump(const Duration(milliseconds: 300));

    // Two-half strip: current «الأقسام» on white, next «افتحها» under colour
    // (white copy clipped to the coloured half, so it appears twice).
    expect(find.text('الأقسام'), findsWidgets);
    expect(find.text('افتحها من اطلبها'), findsWidgets);

    // Scroll down then back up a little: sibha reappears while scrolling
    // up («الكل» bead + filters).
    await tester.drag(find.byType(CustomScrollView), const Offset(0, -500));
    await tester.pump(const Duration(milliseconds: 600));
    await tester.drag(find.byType(CustomScrollView), const Offset(0, 120));
    await tester.pump(const Duration(milliseconds: 600));
    expect(find.text('الكل'), findsWidgets);
    expect(find.byIcon(Icons.tune_rounded), findsWidgets);
    // No active-filter summary bar.
    expect(find.textContaining('تصفية نشطة'), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('dragging the strip selects the next section page inline', (tester) async {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    String? selected;
    await tester.pumpWidget(_home(
      onSelectStripSection: (id) {
        selected = id;
        return true;
      },
    ));
    await tester.pump(const Duration(milliseconds: 300));

    // Strip sits right under the hero banner; drag it rightwards (RTL
    // advance) by more than half its width.
    final strip = find.text('الأقسام').first;
    await tester.ensureVisible(strip);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.drag(strip, const Offset(260, 0));
    await tester.pump(const Duration(milliseconds: 600));
    expect(selected, 'rewards');

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('sibha hides scrolling down and shows scrolling up', (tester) async {
    // Short viewport so the empty test feed can scroll past the pin point.
    tester.view.physicalSize = const Size(400, 360);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_home());
    await tester.pump(const Duration(milliseconds: 300));

    // Scroll down past the sibha pin point: pinned sibha hides.
    await tester.drag(find.byType(CustomScrollView), const Offset(0, -700));
    await tester.pump(const Duration(milliseconds: 800));
    await tester.pump();
    await tester.pump();
    final pinned = find.byKey(const ValueKey('pinned-sibha'));
    expect(pinned, findsOneWidget);
    expect(tester.widget<AnimatedSlide>(pinned).offset, const Offset(0, -1.25));

    // Scroll back up: pinned sibha shows again.
    await tester.drag(find.byType(CustomScrollView), const Offset(0, 50));
    await tester.pump(const Duration(milliseconds: 800));
    await tester.pump();
    await tester.pump();
    expect(tester.widget<AnimatedSlide>(pinned).offset, Offset.zero);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('non-sections section page renders inline under the strip', (tester) async {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_home(
      selectedStripSectionId: 'rewards',
      inlineSection: const Center(child: Text('صفحة افتحها الفعلية')),
    ));
    await tester.pump(const Duration(milliseconds: 300));

    await tester.drag(find.byType(CustomScrollView), const Offset(0, -500));
    await tester.pump(const Duration(milliseconds: 600));
    expect(find.text('صفحة افتحها الفعلية'), findsOneWidget);
    // Sibha/products of «الأقسام» are not shown under another section.
    expect(find.text('الكل'), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
