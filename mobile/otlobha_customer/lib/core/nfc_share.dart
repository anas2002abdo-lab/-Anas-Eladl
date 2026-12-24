/// «شارك اطلبها بـNFC» (أنس 2026-12-24): رابط الموقع اللي بيتبث
/// موبايل لموبايل من «حسابي». كتابة كارت NFC في الداش بورد بس.
/// المنطق النقي هنا عشان يتختبر من غير جهاز.
const String otlobhaSiteUrl = 'https://otlobha.pages.dev/';

/// حالات بث NFC موبايل لموبايل (HCE في أندرويد).
enum NfcBroadcastState { idle, broadcasting, unsupported, disabled, iosSender }

String nfcBroadcastMessageAr(NfcBroadcastState state) {
  switch (state) {
    case NfcBroadcastState.idle:
      return 'دوس «ابدأ البث بـNFC» وقرّب موبايلك من موبايل صاحبك، هيفتح اطلبها عنده على طول.';
    case NfcBroadcastState.broadcasting:
      return 'البث شغال دلوقتي: قرّب موبايلك من موبايل صاحبك (ضهر في ضهر) وخلّيهم ثابتين ثواني لحد ما يفتح عنده.';
    case NfcBroadcastState.unsupported:
      return 'موبايلك ما فيهوش NFC أو ما بيدعمش البث. استخدم QR تحت.';
    case NfcBroadcastState.disabled:
      return 'NFC مقفول في موبايلك. شغّله من إعدادات الموبايل وحاول تاني.';
    case NfcBroadcastState.iosSender:
      return 'آبل ما بتسمحش لتطبيق عادي يبث NFC من الآيفون، فالإرسال من هنا مش متاح. الآيفون يقدر يستقبل: قرّبه من موبايل أندرويد بيبث اطلبها أو من كارت NFC وهيفتح الرابط. وللإرسال من آيفونك استخدم QR أو المشاركة تحت.';
  }
}

/// مدة نافذة البث بعد ضغطة الزر.
const Duration nfcBroadcastWindow = Duration(minutes: 2);

String nfcShareTextAr([String url = otlobhaSiteUrl]) =>
    'اطلبها – كل اللي محتاجه في طلب واحد: $url';
