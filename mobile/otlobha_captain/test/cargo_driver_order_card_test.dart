import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_captain/widgets/cargo_driver_order_card.dart';

// Scenario from أنس's phone screenshot (2026-12-23): order accepted,
// 1 worker needed, 0 accepted, 1 attached photo, no structured items.
Map<String, dynamic> sampleMove() => {
      'id': 'cmv_test',
      'request_number': 'MOV-16595',
      'status': 'captain_assigned',
      'captain_id': 'cap1',
      'offered_captain_id': null,
      'customer_name': 'Anas Abdo',
      'customer_phone': '01000000000',
      'vehicle_label_ar': 'تروسيكل',
      'distance_km': 11.71,
      'pickup_address': 'معرض كيان للأجهزة الكهربائية، البصراط، طريق المنصورة-المنزلة',
      'pickup_lat': 31.15,
      'pickup_lng': 31.93,
      'dropoff_address': 'بني هلال، مركز المنزلة، الدقهلية',
      'dropoff_lat': 31.16,
      'dropoff_lng': 31.94,
      'items': <dynamic>[],
      'items_description': '',
      'photos': ['cargo-photo-1'],
      'workers': <dynamic>[],
      'workers_count': 1,
      'workers_accepted_count': 0,
      'workers_arrived_count': 0,
      'floor_notes': '',
      'scheduled_at': null,
      'created_at': DateTime.now().toIso8601String(),
      'base_fare': 120,
      'distance_fare': 77,
      'workers_fare': 50,
      'estimated_total': 247,
      'final_total': 247,
    };

Future<void> loadArabicFontIfPresent() async {
  // Local visual proof only: use a system Arabic font when available so
  // the rendered screenshot shows real glyphs instead of test boxes.
  const candidates = [
    '/usr/share/fonts/truetype/noto/NotoKufiArabic-Regular.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
  ];
  for (final path in candidates) {
    final file = File(path);
    if (file.existsSync()) {
      final bytes = file.readAsBytesSync();
      final loader = FontLoader('ProofArabic')
        ..addFont(Future.value(ByteData.view(bytes.buffer)));
      await loader.load();
      break;
    }
  }
  // Latin/digits + Material icons for the proof render.
  const extras = {
    'Roboto': '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    'MaterialIcons':
        '/home/hatch/workspace/tools/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
  };
  for (final e in extras.entries) {
    final file = File(e.value);
    if (file.existsSync()) {
      final bytes = file.readAsBytesSync();
      final loader = FontLoader(e.key)
        ..addFont(Future.value(ByteData.view(bytes.buffer)));
      await loader.load();
    }
  }
}

void main() {
  testWidgets('cargo driver card matches approved division, no map',
      (tester) async {
    // Fonts only for the local proof render; loading them in a plain
    // test run leaves a system-fonts relayout callback behind.
    if ((Platform.environment['CARGO_PROOF_PNG'] ?? '').isNotEmpty) {
      await loadArabicFontIfPresent();
    }
    tester.view.physicalSize = const Size(780, 2400);
    tester.view.devicePixelRatio = 2.0;
    addTearDown(tester.view.reset);

    final boundaryKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData(fontFamily: 'ProofArabic', fontFamilyFallback: const ['Roboto']),
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(
            backgroundColor: const Color(0xFFF5F6FA),
            body: RepaintBoundary(
              key: boundaryKey,
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: CargoDriverOrderCard(
                  move: sampleMove(),
                  onAdvance: (_, {otp}) async {},
                  onRespondOffer: (_) async {},
                  onDirections: (_, __, ___) {},
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Banner + timeline
    expect(find.text('تم قبول الأوردر'), findsOneWidget);
    expect(find.text('#MOV-16595'), findsOneWidget);
    expect(find.text('تم القبول'), findsOneWidget);
    expect(find.text('التحميل'), findsOneWidget);
    expect(find.text('التوصيل'), findsOneWidget);
    // Customer card with WhatsApp + call
    expect(find.text('Anas Abdo'), findsOneWidget);
    expect(find.text('واتساب'), findsOneWidget);
    expect(find.text('اتصال'), findsOneWidget);
    // Location badges + meta row
    expect(find.text('مكان التحميل'), findsOneWidget);
    expect(find.text('مكان الوصول'), findsOneWidget);
    expect(find.text('المسافة'), findsOneWidget);
    expect(find.text('موعد التحميل'), findsOneWidget);
    // Workers: pending card even with 0/1 accepted
    expect(find.text('0/1 عمال'), findsOneWidget);
    expect(find.text('عامل تحميل وتنزيل'), findsOneWidget);
    expect(find.text('مساعد تحميل • مستني عامل يقبل'), findsOneWidget);
    // Items photo
    expect(find.text('الأغراض'), findsOneWidget);
    expect(find.text('1 صور مرفقة من العميل'), findsOneWidget);
    // Payment / notes / details
    expect(find.text('247 ج'), findsOneWidget);
    expect(find.text('الإجمالي المستحق'), findsOneWidget);
    expect(find.text('تفاصيل الأوردر'), findsOneWidget);
    // Big action button with honest waiting reason
    expect(find.text('في الطريق للتحميل'), findsWidgets);
    expect(find.text('مستني العمال: قبل 0 من 1'), findsOneWidget);
    // No map anywhere on the cargo driver screen
    expect(find.textContaining('خريطة'), findsNothing);

    // Optional visual proof render (set CARGO_PROOF_PNG to a file path).
    final proofPath = Platform.environment['CARGO_PROOF_PNG'];
    if (proofPath != null && proofPath.isNotEmpty) {
      await tester.runAsync(() async {
        final boundary = boundaryKey.currentContext!.findRenderObject()
            as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: 2.0);
        final byteData =
            await image.toByteData(format: ui.ImageByteFormat.png);
        File(proofPath).writeAsBytesSync(byteData!.buffer.asUint8List());
      });
    }
  });
}
