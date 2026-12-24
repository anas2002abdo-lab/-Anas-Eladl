import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, Nfc, Share2 } from 'lucide-react';
import { OTLOBHA_SITE_URL, shareTextAr } from '../lib/nfcShare';

// «شارك اطلبها بـNFC» في «حسابي» بالموقع: البث موبايل-لموبايل من
// التطبيق، وQR/المشاركة/النسخ من هنا. كتابة كارت NFC اتنقلت للداش
// بورد بس (أنس 2026-12-24)، مش من حساب العميل.
export default function NfcShareCard({ onNotify }: { onNotify?: (msg: string) => void }) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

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
            عايز صاحبك يدخل على اطلبها بتقريب موبايلك من موبايله؟ افتح تطبيق اطلبها على
            أندرويد، «حسابي»، «ابدأ البث بـNFC»، وقرّب موبايلك من موبايل صاحبك فيفتح اطلبها
            عنده على طول. صفحة الويب في Chrome ما تقدرش تبث موبايل-لموبايل، فمن هنا تقدر
            تشارك الرابط أو تنسخه أو توريه QR.
          </p>
        </div>
      </div>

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
