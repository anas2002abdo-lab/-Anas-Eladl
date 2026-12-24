import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_customer/core/nfc_share.dart';

void main() {
  test('site url broadcast to the other phone', () {
    expect(otlobhaSiteUrl, 'https://otlobha.pages.dev/');
    expect(nfcShareTextAr(), contains(otlobhaSiteUrl));
  });

  test('broadcast messages are phone-to-phone first, iOS sender honest', () {
    expect(
      nfcBroadcastMessageAr(NfcBroadcastState.broadcasting),
      contains('قرّب موبايلك من موبايل صاحبك'),
    );
    expect(
      nfcBroadcastMessageAr(NfcBroadcastState.iosSender),
      contains('ما بتسمحش'),
    );
    expect(
      nfcBroadcastMessageAr(NfcBroadcastState.iosSender),
      contains('يستقبل'),
    );
    for (final state in NfcBroadcastState.values) {
      expect(nfcBroadcastMessageAr(state).length, greaterThan(10));
    }
  });
}
