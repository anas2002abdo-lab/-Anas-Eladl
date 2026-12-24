import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, Nfc } from 'lucide-react';
import {
  OTLOBHA_SITE_URL,
  buildNfcWriteMessage,
  diagnoseNfcSupport,
  nfcStateMessageAr,
  type NfcShareState,
} from '../lib/nfcShare.ts';
import type { Language } from '../shared/types.ts';

declare global {
  interface Window {
    NDEFReader?: new () => {
      write: (message: unknown) => Promise<void>;
    };
  }
}

// «كروت NFC» في الداش بورد (أنس 2026-12-24): كتابة رابط الموقع على
// كارت/استيكر NFC فاضي من لوحة الإدارة بس، مش من حساب العميل.
// الكارت يتحط عند التجار، وأي حد يقرّب موبايله منه يفتح اطلبها.
export function AdminNfcCardsSection({
  lang,
  onNotify,
}: {
  lang: Language;
  onNotify: (msg: string) => void;
}) {
  const isAr = lang === 'ar';
  const [state, setState] = useState<NfcShareState>('ready');
  const [detail, setDetail] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [writtenCount, setWrittenCount] = useState(0);

  const diagnosis = diagnoseNfcSupport({
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext,
    hasNdefReader: typeof window !== 'undefined' && 'NDEFReader' in window,
  });
  const effectiveState: NfcShareState = diagnosis.supported ? state : 'unsupported';

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(OTLOBHA_SITE_URL, { width: 320, margin: 1 })
      .then((url) => {
        if (alive) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const writeTag = async () => {
    if (!diagnosis.supported || !window.NDEFReader) return;
    setDetail('');
    setState('waiting');
    try {
      const reader = new window.NDEFReader();
      await reader.write(buildNfcWriteMessage());
      setState('done');
      setWrittenCount((c) => c + 1);
      onNotify(nfcStateMessageAr('done'));
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const message = err instanceof Error ? err.message : '';
      if (name === 'NotAllowedError') {
        setState('error');
        setDetail('المتصفح رفض الكتابة. اسمح بـNFC للموقع وحاول تاني.');
      } else if (name === 'NotSupportedError') {
        setState('unsupported');
      } else {
        setState('error');
        setDetail(message || '');
      }
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(OTLOBHA_SITE_URL);
      setCopied(true);
      onNotify(isAr ? 'اتنسخ رابط اطلبها ✓' : 'Otlobha link copied ✓');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify(OTLOBHA_SITE_URL);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 max-w-2xl">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl bg-[#FEF2F2] text-[#A92224] flex items-center justify-center">
            <Nfc className="w-6 h-6" />
          </span>
          <div>
            <h2 className="text-base font-black text-slate-900">
              {isAr ? 'كروت NFC' : 'NFC Cards'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'اكتب رابط اطلبها على كارت أو استيكر NFC فاضي، وحطه عند التجار: أي عميل يقرّب موبايله منه هيفتح الموقع على طول. الكتابة من المتصفح بتشتغل على Chrome أندرويد، وقراءة الكارت بتفتح الموقع على أي موبايل فيه NFC.'
                : 'Write the Otlobha link to a blank NFC card/sticker for merchants. Writing works in Chrome on Android; reading opens the site on any NFC phone.'}
            </p>
          </div>
        </div>

        <p
          className={`text-sm font-bold rounded-xl px-3 py-2.5 ${
            effectiveState === 'done'
              ? 'bg-emerald-50 text-emerald-700'
              : effectiveState === 'error'
                ? 'bg-rose-50 text-rose-700'
                : 'bg-amber-50 text-amber-800'
          }`}
        >
          {diagnosis.supported
            ? nfcStateMessageAr(effectiveState, detail || undefined)
            : diagnosis.messageAr}
        </p>

        {diagnosis.supported && (
          <button
            type="button"
            disabled={state === 'waiting'}
            onClick={writeTag}
            className="w-full flex items-center justify-center gap-2 py-3 bg-[#A92224] hover:bg-[#8F1B1E] disabled:opacity-60 text-white rounded-xl text-sm font-black min-h-[48px]"
          >
            <Nfc className="w-5 h-5" />
            <span>
              {state === 'waiting'
                ? isAr
                  ? 'مستني الكارت… قرّبه من ضهر الموبايل'
                  : 'Waiting for the card…'
                : state === 'done'
                  ? isAr
                    ? 'اكتب كارت تاني'
                    : 'Write another card'
                  : isAr
                    ? 'اكتب رابط اطلبها على الكارت'
                    : 'Write Otlobha link to card'}
            </span>
          </button>
        )}

        {writtenCount > 0 && (
          <p className="text-xs font-bold text-emerald-700">
            {isAr
              ? `اتكتب ${writtenCount} كارت في الجلسة دي ✓`
              : `${writtenCount} card(s) written this session ✓`}
          </p>
        )}

        <div className="flex items-center gap-4 border-t border-slate-100 pt-4">
          {qrDataUrl && (
            <img
              src={qrDataUrl}
              alt="QR رابط اطلبها"
              className="w-28 h-28 rounded-xl border border-slate-200"
            />
          )}
          <div className="flex-1 space-y-2">
            <p className="text-xs font-bold text-slate-700">
              {isAr ? 'احتياطي للي موبايله مفيهوش NFC:' : 'Fallback without NFC:'}
            </p>
            <p dir="ltr" className="text-xs font-bold text-slate-600 break-all text-left">
              {OTLOBHA_SITE_URL}
            </p>
            <button
              type="button"
              onClick={copyLink}
              className="flex items-center justify-center gap-1.5 px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 min-h-[38px]"
            >
              {copied ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copied ? (isAr ? 'اتنسخ' : 'Copied') : isAr ? 'نسخ الرابط' : 'Copy link'}
            </button>
            <p className="text-[11px] text-slate-500">
              {isAr
                ? 'حط QR جنب الكارت على نفس الاستيكر، كده غطيت الكل.'
                : 'Put the QR next to the card to cover everyone.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
