import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_admin/core/admin_theme.dart';
import 'package:otlobha_admin/widgets/admin_page_kit.dart';

void main() {
  test('every notification deep link opens its exact page', () {
    expect(adminDeepLinkTarget('order:123'), 'orders');
    expect(adminDeepLinkTarget('task:9'), 'tasks');
    expect(adminDeepLinkTarget('daily_shift'), 'daily_shift');
    expect(adminDeepLinkTarget('rewards'), 'rewards');
    expect(adminDeepLinkTarget('radar'), 'rewards');
    expect(adminDeepLinkTarget('whatsapp'), 'whatsapp');
    expect(adminDeepLinkTarget('provider_support'), 'craftsman_support');
    expect(adminDeepLinkTarget('banners'), 'storefront');
    expect(adminDeepLinkTarget('fleet'), 'captains');
    expect(adminDeepLinkTarget(''), 'alerts');
    expect(adminDeepLinkTarget('something-unknown'), 'alerts');
  });

  test('page kit value helpers parse server rows', () {
    expect(asMap({'a': 1})['a'], 1);
    expect(asMap(null), isEmpty);
    expect(asMapList([{'a': 1}, 'x']).length, 1);
    expect(numVal('12.5'), 12.5);
    expect(intVal('7'), 7);
    expect(strVal('  ', 'بديل'), 'بديل');
    expect(boolVal(1), isTrue);
    expect(boolVal('true'), isTrue);
    expect(boolVal(0), isFalse);
  });

  testWidgets('page header and stat card render in light and dark', (tester) async {
    for (final theme in [buildAdminLightTheme(), buildAdminDarkTheme()]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: const Directionality(
            textDirection: TextDirection.rtl,
            child: Scaffold(
              body: Column(
                children: [
                  AdminPageHeader(
                    title: 'الوردية اليومية',
                    subtitle: 'حساب الكباتن والتجار والصنايعية',
                    icon: Icons.schedule_rounded,
                  ),
                  AdminStatsGrid(cards: [
                    AdminStatCard(
                      label: 'طلبات الوردية',
                      value: '12',
                      icon: Icons.receipt_rounded,
                    ),
                    AdminStatCard(
                      label: 'عمولة المنصة',
                      value: '100 ج.م',
                      icon: Icons.percent_rounded,
                    ),
                  ]),
                  AdminRowCard(
                    title: 'كابتن علي',
                    subtitle: '5 أوردر · إجمالي 500 ج.م',
                    icon: Icons.two_wheeler_rounded,
                    badge: 'ظاهر',
                  ),
                ],
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('الوردية اليومية'), findsOneWidget);
      expect(find.text('طلبات الوردية'), findsOneWidget);
      expect(find.text('كابتن علي'), findsOneWidget);
      expect(find.text('اطلبها · المنزلة، الدقهلية'), findsOneWidget);
    }
  });

  testWidgets('shift card shows every number in its own tile', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildAdminLightTheme(),
        home: const Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(
            body: AdminRowCard(
              title: 'as',
              subtitle: '01000000000',
              icon: Icons.two_wheeler_rounded,
              tiles: [
                AdminInfoTile(
                  label: 'الأوردرات',
                  value: '1 أوردر',
                  icon: Icons.receipt_rounded,
                ),
                AdminInfoTile(
                  label: 'إجمالي الأوردرات',
                  value: '357 ج.م',
                  icon: Icons.payments_rounded,
                ),
                AdminInfoTile(
                  label: 'عمولة المنصة (ليا)',
                  value: '4.50 ج.م',
                  icon: Icons.percent_rounded,
                ),
                AdminInfoTile(
                  label: 'كاش معاه يسلّمه',
                  value: '342 ج.م',
                  icon: Icons.account_balance_wallet_rounded,
                ),
                AdminInfoTile(
                  label: 'مدفوع شبكة',
                  value: '0 ج.م',
                  icon: Icons.credit_card_rounded,
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    // كل معلومة لوحدها: العنوان في خانة والقيمة في خانة،
    // ومفيش سطر أرقام داخل في بعضه.
    for (final text in [
      'الأوردرات',
      '1 أوردر',
      'إجمالي الأوردرات',
      '357 ج.م',
      'عمولة المنصة (ليا)',
      '4.50 ج.م',
      'كاش معاه يسلّمه',
      '342 ج.م',
      'مدفوع شبكة',
      '0 ج.م',
    ]) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.textContaining('· إجمالي'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
