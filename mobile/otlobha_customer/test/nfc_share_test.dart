import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:otlobha_customer/core/nfc_share.dart';

void main() {
  test('site url written on the tag', () {
    expect(otlobhaSiteUrl, 'https://otlobha.pages.dev/');
    expect(nfcShareTextAr(), contains(otlobhaSiteUrl));
  });

  test('NDEF URI payload uses https prefix code 0x04', () {
    final payload = ndefUriPayload(otlobhaSiteUrl);
    expect(payload.first, 0x04);
    expect(utf8.decode(payload.sublist(1)), 'otlobha.pages.dev/');
  });

  test('every state has a clear Arabic message', () {
    for (final state in NfcShareState.values) {
      expect(nfcShareStateMessageAr(state).length, greaterThan(10));
    }
    expect(
      nfcShareStateMessageAr(NfcShareState.waiting),
      contains('قرّب الكارت'),
    );
    expect(
      nfcShareStateMessageAr(NfcShareState.done),
      contains('اتكتب رابط اطلبها'),
    );
    expect(
      nfcShareStateMessageAr(NfcShareState.error, detail: 'سبب'),
      contains('سبب'),
    );
    expect(
      nfcShareStateMessageAr(NfcShareState.unsupported),
      contains('QR'),
    );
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
