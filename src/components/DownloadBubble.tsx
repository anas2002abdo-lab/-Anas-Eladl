import React, { useEffect, useRef, useState } from 'react';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import { apiUrl } from '../lib/apiBase.ts';
import { usePWAInstall } from '../lib/usePWAInstall.ts';

// فقاعة تنزيل التطبيق العائمة (أنس 2026-12-27): دائرية لاصقة على طرف
// الشاشة زي فقاعات ماسنجر، تظهر بحركة رسالة ومعاها بطاقة كلام تنكمش،
// قابلة للسحب والقفل، والقفل محفوظ على جهاز العميل. إعداداتها من
// لوحة تحكم الإدارة؛ لو السيرفر لسه ما اتنشرش بالإعدادات تشتغل
// بالافتراضي: رسالة «نزّل تطبيق اطلبها» وفعل التثبيت.

interface BubbleSettings {
  is_enabled: boolean;
  message_ar: string;
  action_type: 'install' | 'link' | 'file';
  action_url: string;
  file_name: string;
  has_file: boolean;
  show_delay_seconds: number;
  message_seconds: number;
  reshow_after_days: number;
  side: 'left' | 'right';
}

const DEFAULTS: BubbleSettings = {
  is_enabled: true,
  message_ar: 'نزّل تطبيق اطلبها',
  action_type: 'install',
  action_url: '',
  file_name: '',
  has_file: false,
  show_delay_seconds: 5,
  message_seconds: 6,
  reshow_after_days: 7,
  side: 'left',
};

const DISMISSED_KEY = 'otlobha-download-bubble-dismissed-at';
const BUBBLE_SIZE = 56;

export function DownloadBubble({ onNotify }: { onNotify?: (msg: string) => void }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [settings, setSettings] = useState<BubbleSettings | null>(null);
  const [visible, setVisible] = useState(false);
  const [showMessage, setShowMessage] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(apiUrl('/api/download-bubble'), { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('no settings yet');
        return (await res.json()) as Partial<BubbleSettings>;
      })
      .then((data) => {
        if (alive) setSettings({ ...DEFAULTS, ...data });
      })
      .catch(() => {
        // Server publish may lag the website publish; defaults keep the
        // bubble working (install action) until settings arrive.
        if (alive) setSettings(DEFAULTS);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!settings || !settings.is_enabled) return;
    if (settings.action_type === 'install' && isInstalled) return;
    try {
      const dismissedAt = Number(localStorage.getItem(DISMISSED_KEY) || 0);
      if (dismissedAt > 0) {
        if (settings.reshow_after_days <= 0) return;
        const reshowAt = dismissedAt + settings.reshow_after_days * 24 * 60 * 60 * 1000;
        if (Date.now() < reshowAt) return;
      }
    } catch {
      // storage unavailable: show anyway
    }
    const delayMs = Math.max(0, settings.show_delay_seconds) * 1000;
    const timer = window.setTimeout(() => {
      setVisible(true);
      setShowMessage(true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [settings, isInstalled]);

  useEffect(() => {
    if (!visible || !settings || settings.message_seconds <= 0) return;
    const timer = window.setTimeout(() => setShowMessage(false), settings.message_seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [visible, settings]);

  if (!settings || !settings.is_enabled || !visible) return null;
  if (settings.action_type === 'install' && isInstalled) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setVisible(false);
  };

  const handleAction = async () => {
    if (settings.action_type === 'link' && settings.action_url) {
      window.open(settings.action_url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (settings.action_type === 'file' && settings.has_file) {
      const a = document.createElement('a');
      a.href = apiUrl('/api/download-bubble/file');
      a.download = settings.file_name || 'otlobha-download';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    // install
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        onNotify?.('تم تثبيت تطبيق اطلبها على جهازك بنجاح');
        setVisible(false);
      }
      return;
    }
    setShowHelp(true);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 8) drag.moved = true;
    if (!drag.moved) return;
    const x = Math.min(Math.max(4, drag.origX + dx), window.innerWidth - BUBBLE_SIZE - 4);
    const y = Math.min(Math.max(4, drag.origY + dy), window.innerHeight - BUBBLE_SIZE - 4);
    setPos({ x, y });
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (!drag.moved) {
      void handleAction();
      return;
    }
    // Snap to the nearest screen edge, like Messenger chat heads.
    setPos((current) => {
      if (!current) return current;
      const snapLeft = current.x + BUBBLE_SIZE / 2 < window.innerWidth / 2;
      return { x: snapLeft ? 10 : window.innerWidth - BUBBLE_SIZE - 10, y: current.y };
    });
  };

  const onLeft = pos ? pos.x + BUBBLE_SIZE / 2 < window.innerWidth / 2 : settings.side === 'left';
  const bubbleStyle: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y }
    : settings.side === 'left'
      ? { left: 10, bottom: 118 }
      : { right: 10, bottom: 118 };

  return (
    <>
      <style>{`
        @keyframes otlobha-bubble-pop {
          0% { transform: scale(0) translateY(16px); opacity: 0; }
          60% { transform: scale(1.12) translateY(-2px); opacity: 1; }
          100% { transform: scale(1) translateY(0); opacity: 1; }
        }
        @keyframes otlobha-bubble-msg {
          0% { transform: scale(0.6); opacity: 0; }
          100% { transform: scale(1); opacity: 1; }
        }
      `}</style>
      <div className="fixed z-40" style={bubbleStyle} dir="rtl">
        <div className={`relative flex items-center ${onLeft ? 'flex-row' : 'flex-row-reverse'}`}>
          <div className="relative" style={{ animation: 'otlobha-bubble-pop 0.45s cubic-bezier(0.2, 1.4, 0.4, 1) both' }}>
            <button
              type="button"
              aria-label={settings.message_ar}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              className="block rounded-full shadow-[0_8px_24px_rgba(169,34,36,0.45)] ring-2 ring-[#F5A623] bg-[#A92224] touch-none select-none cursor-pointer active:scale-95 transition-transform"
              style={{ width: BUBBLE_SIZE, height: BUBBLE_SIZE }}
            >
              <img
                src="/assets/brand/otlobha-logo-header.webp"
                alt="اطلبها"
                draggable={false}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.src.endsWith('.jpg')) {
                    img.src = '/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg';
                  }
                }}
                className="w-full h-full rounded-full object-cover pointer-events-none"
              />
              <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 rounded-full bg-[#F5A623] text-[#A92224] flex items-center justify-center ring-2 ring-white pointer-events-none">
                <Download className="w-3 h-3" strokeWidth={3} />
              </span>
            </button>
            <button
              type="button"
              aria-label="إغلاق"
              onClick={dismiss}
              className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-800 text-white flex items-center justify-center shadow ring-2 ring-white cursor-pointer"
            >
              <X className="w-3 h-3" strokeWidth={3} />
            </button>
          </div>
          {showMessage && (
            <button
              type="button"
              onClick={() => void handleAction()}
              className={`max-w-[190px] bg-white text-slate-900 text-[13px] font-black leading-snug px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.18)] border border-slate-100 cursor-pointer text-start ${
                onLeft ? 'mr-2 rounded-2xl rounded-br-sm' : 'ml-2 rounded-2xl rounded-bl-sm'
              }`}
              style={{
                animation: 'otlobha-bubble-msg 0.3s ease-out both',
                transformOrigin: onLeft ? 'bottom right' : 'bottom left',
              }}
            >
              {settings.message_ar}
            </button>
          )}
        </div>
      </div>

      {showHelp && (
        <div className="fixed inset-0 z-[80] bg-slate-950/60 flex items-end sm:items-center justify-center p-4" dir="rtl">
          <div className="bg-white rounded-3xl w-full max-w-sm p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-black text-slate-900">{settings.message_ar}</h3>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setShowHelp(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {isIOS ? (
              <ol className="space-y-3 text-sm font-semibold text-slate-700">
                <li className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-full bg-[#A92224] text-white flex items-center justify-center shrink-0">
                    <Share className="w-4 h-4" />
                  </span>
                  اضغط زر المشاركة في متصفح سفاري تحت
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-full bg-[#A92224] text-white flex items-center justify-center shrink-0">
                    <SquarePlus className="w-4 h-4" />
                  </span>
                  اختر «إضافة إلى الشاشة الرئيسية»
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-full bg-[#F5A623] text-[#A92224] font-black flex items-center justify-center shrink-0">٣</span>
                  اضغط «إضافة» وهتلاقي اطلبها على شاشتك كتطبيق
                </li>
              </ol>
            ) : (
              <ol className="space-y-3 text-sm font-semibold text-slate-700">
                <li>افتح قائمة المتصفح (النقط الثلاث فوق)</li>
                <li>اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»</li>
                <li>أكّد التثبيت وهتلاقي اطلبها على شاشتك كتطبيق</li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="w-full py-2.5 rounded-xl bg-[#A92224] text-white text-sm font-black cursor-pointer"
            >
              تمام، فهمت
            </button>
          </div>
        </div>
      )}
    </>
  );
}
