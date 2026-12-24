import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, Nfc, Share2 } from 'lucide-react';
import {
  OTLOBHA_SITE_URL,
  buildNfcWriteMessage,
  diagnoseNfcSupport,
  nfcStateMessageAr,
  shareTextAr,
  type NfcShareState,
} from '../lib/nfcShare';

declare global {
  interface Window {
    NDEFReader?: new () => {
      write: (message: unknown) => Promise<void>;
    };
  }
}

export default function NfcShareCard({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [state, setState] = useState<NfcShareState>('ready');
  const [detail, setDetail] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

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
      onNotify?.(nfcStateMessageAr('done'));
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

  const shareLink = async () => {
    const text = shareTextAr();
    try {
      if (navigator.share) {
        await navigator.share({ title: 'اطلبها المنزلة', text, url: OTLOBHA_SITE_URL });
        return;
      }
      throw new Error('no-share');
    } catch {
      await copyLink();
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(OTLOBHA_SITE_URL);
      setCopied(true);
      onNotify?.('اتنسخ رابط اطلبها ✓');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify?.(OTLOBHA_SITE_URL);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <span className="w-9 h-9 rounded-xl bg-[#FEF2F2] text-[#A92224] flex items-center justify-center">
          <Nfc className="w-5 h-5" />
        </span>
        <div>
          <h3 className="text-sm font-black text-slate-900">شارك اطلبها بـNFC</h3>
          <p className="text-[11px] text-slate-500">
            عايز صاحبك يدخل على اطلبها بتقريب موبايلك من موبايله؟ البث موبايل-لموبايل بيشتغل
            من تطبيق اطلبها على أندرويد: افتح التطبيق، «حسابي»، «ابدأ البث بـNFC»، وقرّب
            موبايلك من موبايل صاحبك فيفتح اطلبها عنده على طول. صفحة الويب في Chrome ما تقدرش
            تبث موبايل-لموبايل، لكن تقدر تكتب رابط الموقع على كارت أو استيكر NFC فاضي من هنا.
          </p>
        </div>
      </div>

      <p
        className={`text-xs font-bold rounded-xl px-3 py-2 ${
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
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#A92224] hover:bg-[#8F1B1E] disabled:opacity-60 text-white rounded-xl text-xs font-black min-h-[42px]"
        >
          <Nfc className="w-4 h-4" />
          <span>{state === 'waiting' ? 'مستني الكارت…' : 'اكتب رابط اطلبها على الكارت'}</span>
        </button>
      )}

      <div className="flex items-center gap-3">
        {qrDataUrl && (
          <img
            src={qrDataUrl}
            alt="QR رابط اطلبها"
            className="w-24 h-24 rounded-xl border border-slate-200"
          />
        )}
        <div className="flex-1 space-y-2">
          <p dir="ltr" className="text-[11px] font-bold text-slate-600 break-all text-left">
            {OTLOBHA_SITE_URL}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={shareLink}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold min-h-[38px]"
            >
              <Share2 className="w-3.5 h-3.5" /> مشاركة الرابط
            </button>
            <button
              type="button"
              onClick={copyLink}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 min-h-[38px]"
            >
              {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'اتنسخ' : 'نسخ الرابط'}
            </button>
          </div>
          <p className="text-[10px] text-slate-500">
            أو خلّي اللي قدامك يصوّر QR بكاميرا موبايله فيفتح الموقع.
          </p>
        </div>
      </div>
    </div>
  );
}
