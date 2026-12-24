import 'dart:convert';
import 'dart:typed_data';

/// «شارك اطلبها بـNFC» (أنس 2026-12-24): رابط الموقع اللي بيتكتب على
/// كارت/استيكر NFC فاضي من «حسابي»، فأي حد يقرّب موبايله من الكارت
/// يفتح اطلبها. المنطق النقي هنا عشان يتختبر من غير جهاز.
const String otlobhaSiteUrl = 'https://otlobha.pages.dev/';

enum NfcShareState { ready, waiting, done, error, unsupported, disabled }

/// حالات بث NFC موبايل لموبايل (HCE في أندرويد).
enum NfcBroadcastState { idle, broadcasting, unsupported, disabled, iosSender }

String nfcBroadcastMessageAr(NfcBroadcastState state) {
  switch (state) {
    case NfcBroadcastState.idle:
      return 'دوس «ابدأ البث بـNFC» وقرّب موبايلك من موبايل صاحبك، هيفتح اطلبها عنده على طول.';
    case NfcBroadcastState.broadcasting:
      return 'البث شغال دلوقتي: قرّب موبايلك من موبايل صاحبك (ضهر في ضهر) وخلّيهم ثابتين ثواني لحد ما يفتح عنده.';
    case NfcBroadcastState.unsupported:
      return 'موبايلك ما فيهوش NFC أو ما بيدعمش البث. استخدم كارت NFC أو QR تحت.';
    case NfcBroadcastState.disabled:
      return 'NFC مقفول في موبايلك. شغّله من إعدادات الموبايل وحاول تاني.';
    case NfcBroadcastState.iosSender:
      return 'آبل ما بتسمحش لتطبيق عادي يبث NFC من الآيفون، فالإرسال من هنا مش متاح. الآيفون يقدر يستقبل: قرّبه من موبايل أندرويد بيبث اطلبها أو من كارت NFC وهيفتح الرابط. وللإرسال من آيفونك استخدم QR أو المشاركة تحت.';
  }
}

/// مدة نافذة البث بعد ضغطة الزر.
const Duration nfcBroadcastWindow = Duration(minutes: 2);

String nfcShareStateMessageAr(NfcShareState state, {String? detail}) {
  switch (state) {
    case NfcShareState.ready:
      return 'جاهز: دوس الزر وقرّب موبايلك من كارت أو استيكر NFC فاضي.';
    case NfcShareState.waiting:
      return 'قرّب الكارت من ضهر الموبايل وخلّيه ثابت لحد ما تخلص الكتابة…';
    case NfcShareState.done:
      return 'تم ✓ اتكتب رابط اطلبها على الكارت. أي حد يقرّب موبايله منه هيفتح الموقع.';
    case NfcShareState.error:
      return detail != null && detail.isNotEmpty
          ? 'ما تمتش الكتابة: $detail'
          : 'ما تمتش الكتابة. اتأكد إن الكارت فاضي وقابل للكتابة وإن NFC شغال في الموبايل، وحاول تاني.';
    case NfcShareState.disabled:
      return 'NFC مقفول في موبايلك. شغّله من إعدادات الموبايل وحاول تاني.';
    case NfcShareState.unsupported:
      return 'موبايلك ما فيهوش NFC أو ما بيدعمش الكتابة. شارك الرابط أو انسخه أو استخدم QR، وقراءة الكارت بتفتح الموقع عادي على أي موبايل.';
  }
}

String nfcShareTextAr([String url = otlobhaSiteUrl]) =>
    'اطلبها – كل اللي محتاجه في طلب واحد: $url';

/// NDEF URI record payload: prefix code byte + rest of the URI.
/// 0x04 = "https://", so the payload is 0x04 + "otlobha.pages.dev/".
Uint8List ndefUriPayload(String url) {
  const prefixes = <String, int>{
    'https://www.': 0x02,
    'http://www.': 0x01,
    'https://': 0x04,
    'http://': 0x03,
  };
  for (final entry in prefixes.entries) {
    if (url.startsWith(entry.key)) {
      return Uint8List.fromList([
        entry.value,
        ...utf8.encode(url.substring(entry.key.length)),
      ]);
    }
  }
  return Uint8List.fromList([0x00, ...utf8.encode(url)]);
}
