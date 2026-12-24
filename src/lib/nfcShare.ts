// «شارك اطلبها بـNFC» (أنس 2026-12-24): كتابة رابط الموقع على كارت/
// استيكر NFC فاضي من «حسابي» في الموقع والتطبيق، فأي حد يقرّب موبايله
// من الكارت يفتح اطلبها. المنطق النقي هنا عشان يتختبر من غير متصفح.

export const OTLOBHA_SITE_URL = 'https://otlobha.pages.dev/';

export type NfcShareState =
  | 'ready'
  | 'waiting'
  | 'done'
  | 'error'
  | 'unsupported'
  | 'disabled';

export interface NfcShareEnv {
  isSecureContext: boolean;
  hasNdefReader: boolean;
}

export interface NfcSupportDiagnosis {
  supported: boolean;
  reason: 'ok' | 'insecure-context' | 'no-web-nfc';
  messageAr: string;
}

export function diagnoseNfcSupport(env: NfcShareEnv): NfcSupportDiagnosis {
  if (!env.isSecureContext) {
    return {
      supported: false,
      reason: 'insecure-context',
      messageAr: 'كتابة NFC محتاجة رابطًا آمنًا (https). افتح الموقع من رابطه الرسمي وحاول تاني.',
    };
  }
  if (!env.hasNdefReader) {
    return {
      supported: false,
      reason: 'no-web-nfc',
      messageAr:
        'المتصفح ده ما بيدعمش كتابة NFC (الكتابة من المتصفح بتشتغل على Chrome أندرويد). قراءة الكارت بتفتح الموقع عادي على أي موبايل، وتقدر تشارك الرابط أو تنسخه أو تستخدم QR من هنا.',
    };
  }
  return { supported: true, reason: 'ok', messageAr: '' };
}

export function nfcStateMessageAr(state: NfcShareState, detail?: string): string {
  switch (state) {
    case 'ready':
      return 'جاهز: دوس الزر وقرّب موبايلك من كارت أو استيكر NFC فاضي.';
    case 'waiting':
      return 'قرّب الكارت من ضهر الموبايل وخلّيه ثابت لحد ما تخلص الكتابة…';
    case 'done':
      return 'تم ✓ اتكتب رابط اطلبها على الكارت. أي حد يقرّب موبايله منه هيفتح الموقع.';
    case 'error':
      return detail
        ? `ما تمتش الكتابة: ${detail}`
        : 'ما تمتش الكتابة. اتأكد إن الكارت فاضي وقابل للكتابة وإن NFC شغال في الموبايل، وحاول تاني.';
    case 'disabled':
      return 'NFC مقفول في موبايلك. شغّله من إعدادات الموبايل وحاول تاني.';
    case 'unsupported':
      return 'الجهاز أو المتصفح ده ما بيدعمش كتابة NFC. شارك الرابط أو انسخه أو استخدم QR.';
  }
}

// Web NFC write payload: one URL record pointing at the customer site.
export function buildNfcWriteMessage(url: string = OTLOBHA_SITE_URL) {
  return { records: [{ recordType: 'url', data: url }] };
}

export function shareTextAr(url: string = OTLOBHA_SITE_URL): string {
  return `اطلبها – كل اللي محتاجه في طلب واحد: ${url}`;
}
