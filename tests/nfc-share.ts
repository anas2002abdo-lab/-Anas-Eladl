// «كروت NFC» في الداش بورد (أنس 2026-12-24): تشخيص الدعم وحالات الكتابة
// ورابط الموقع المكتوب على الكارت.
// Run: npx tsx tests/nfc-share.ts
import {
  OTLOBHA_SITE_URL,
  buildNfcWriteMessage,
  diagnoseNfcSupport,
  nfcStateMessageAr,
  shareTextAr,
} from '../src/lib/nfcShare.ts';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

assert(OTLOBHA_SITE_URL === 'https://otlobha.pages.dev/', 'site url');

// Chrome Android over https: supported.
const ok = diagnoseNfcSupport({ isSecureContext: true, hasNdefReader: true });
assert(ok.supported && ok.reason === 'ok', 'chrome android supported');

// iPhone / in-app browser: no Web NFC -> honest Arabic fallback message.
const iphone = diagnoseNfcSupport({ isSecureContext: true, hasNdefReader: false });
assert(!iphone.supported && iphone.reason === 'no-web-nfc', 'no web nfc');
assert(iphone.messageAr.includes('Chrome أندرويد'), 'explains chrome android');
assert(iphone.messageAr.includes('QR'), 'mentions QR fallback');

// Insecure context gets its own reason.
const insecure = diagnoseNfcSupport({ isSecureContext: false, hasNdefReader: true });
assert(!insecure.supported && insecure.reason === 'insecure-context', 'insecure');

// Write payload is exactly one URL record with the site link.
const msg = buildNfcWriteMessage();
assert(msg.records.length === 1, 'one record');
assert(msg.records[0].recordType === 'url', 'url record');
assert(msg.records[0].data === OTLOBHA_SITE_URL, 'record data is site url');

// Every state has a clear Arabic message.
for (const s of ['ready', 'waiting', 'done', 'error', 'unsupported', 'disabled'] as const) {
  assert(nfcStateMessageAr(s).length > 10, `message for ${s}`);
}
assert(nfcStateMessageAr('waiting').includes('قرّب الكارت'), 'waiting tells to tap');
assert(nfcStateMessageAr('done').includes('اتكتب رابط اطلبها'), 'done confirms');
assert(nfcStateMessageAr('error', 'سبب').includes('سبب'), 'error detail shown');
assert(shareTextAr().includes(OTLOBHA_SITE_URL), 'share text has url');

console.log('nfc-share: ALL PASS');
