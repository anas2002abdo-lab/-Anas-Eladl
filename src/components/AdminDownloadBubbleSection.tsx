import React, { useEffect, useRef, useState } from 'react';
import { Download, FileUp, Link2, Save, Smartphone, Trash2 } from 'lucide-react';
import { apiUrl } from '../lib/apiBase.ts';
import type { Language } from '../shared/types.ts';

// «فقاعة التنزيل» في الإدارة (أنس 2026-12-27): لوحة تحكم الفقاعة
// العائمة في موقع العميل — الرسالة، فعل الضغط (تثبيت / رابط / ملف)،
// وموعد الظهور والرجوع بعد القفل. عناوين فصحى مختصرة وكل قيمة في خانة.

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

const MAX_FILE_BYTES = 8 * 1024 * 1024;

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    credentials: 'include',
    cache: 'no-store',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options?.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالخادم');
  return data as T;
}

export function AdminDownloadBubbleSection({
  lang,
  onNotify,
}: {
  lang: Language;
  onNotify: (msg: string) => void;
}) {
  const isAr = lang === 'ar';
  const [settings, setSettings] = useState<BubbleSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingFile, setPendingFile] = useState<{ name: string; dataUrl: string } | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let alive = true;
    req<BubbleSettings>('/api/download-bubble')
      .then((data) => {
        if (alive) setSettings(data);
      })
      .catch((err) => onNotify(err instanceof Error ? err.message : 'تعذر تحميل إعدادات الفقاعة'));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!settings) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm font-semibold text-slate-500">
        {isAr ? 'جارٍ تحميل إعدادات الفقاعة…' : 'Loading bubble settings…'}
      </div>
    );
  }

  const patch = (partial: Partial<BubbleSettings>) =>
    setSettings((current) => (current ? { ...current, ...partial } : current));

  const onPickFile = (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      onNotify('حجم الملف يتجاوز 8 ميجابايت؛ للملفات الكبيرة استخدم فعل «رابط» وحط رابط الملف');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPendingFile({ name: file.name, dataUrl: String(reader.result || '') });
      setRemoveFile(false);
      patch({ file_name: file.name, has_file: true });
    };
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true);
    try {
      const result = await req<{ ok: boolean; settings: BubbleSettings }>('/api/download-bubble', {
        method: 'PUT',
        body: JSON.stringify({
          ...settings,
          ...(pendingFile
            ? { file_data_url: pendingFile.dataUrl, file_name: pendingFile.name }
            : {}),
          ...(removeFile ? { remove_file: true } : {}),
        }),
      });
      setSettings(result.settings);
      setPendingFile(null);
      setRemoveFile(false);
      onNotify(isAr ? 'تم حفظ إعدادات فقاعة التنزيل' : 'Download bubble settings saved');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الفقاعة');
    } finally {
      setSaving(false);
    }
  };

  const rowLabel = 'px-4 py-3 text-xs font-black text-slate-700 bg-slate-50 border-e border-slate-200 w-44 align-middle';
  const rowCell = 'px-4 py-3 align-middle';
  const inputCls =
    'w-full max-w-md px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#A92224]/30';
  const numCls =
    'w-28 px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-center focus:outline-none focus:ring-2 focus:ring-[#A92224]/30';

  return (
    <div className="space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex items-start gap-3">
        <span className="w-11 h-11 rounded-full bg-[#A92224] ring-2 ring-[#F5A623] text-white flex items-center justify-center shrink-0">
          <Download className="w-5 h-5" />
        </span>
        <div>
          <h2 className="text-base font-black text-slate-900">
            {isAr ? 'فقاعة تنزيل التطبيق' : 'App Download Bubble'}
          </h2>
          <p className="text-xs font-semibold text-slate-500 mt-1 leading-relaxed">
            {isAr
              ? 'أيقونة عائمة في موقع العميل بشكل رسائل ماسنجر. من هنا تضبط رسالتها، وفعل الضغط عليها، وموعد ظهورها ورجوعها بعد قفلها.'
              : 'Floating Messenger-style bubble on the customer website. Control its message, tap action, and timing here.'}
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <table className="w-full border-collapse">
          <tbody className="[&_tr]:border-b [&_tr]:border-slate-100 [&_tr:last-child]:border-b-0">
            <tr>
              <td className={rowLabel}>{isAr ? 'الحالة' : 'Status'}</td>
              <td className={rowCell}>
                <button
                  type="button"
                  onClick={() => patch({ is_enabled: !settings.is_enabled })}
                  className={`px-4 py-2 rounded-xl text-xs font-black cursor-pointer ${
                    settings.is_enabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {settings.is_enabled
                    ? isAr
                      ? 'مفعّلة — اضغط للإيقاف'
                      : 'Enabled — tap to disable'
                    : isAr
                      ? 'موقوفة — اضغط للتشغيل'
                      : 'Disabled — tap to enable'}
                </button>
              </td>
            </tr>
            <tr>
              <td className={rowLabel}>{isAr ? 'الرسالة' : 'Message'}</td>
              <td className={rowCell}>
                <input
                  className={inputCls}
                  value={settings.message_ar}
                  maxLength={120}
                  onChange={(e) => patch({ message_ar: e.target.value })}
                  placeholder="نزّل تطبيق اطلبها"
                />
              </td>
            </tr>
            <tr>
              <td className={rowLabel}>{isAr ? 'فعل الضغط' : 'Tap action'}</td>
              <td className={rowCell}>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'install', label: isAr ? 'تثبيت التطبيق' : 'Install app', icon: Smartphone },
                      { id: 'link', label: isAr ? 'فتح رابط' : 'Open link', icon: Link2 },
                      { id: 'file', label: isAr ? 'تنزيل ملف' : 'Download file', icon: FileUp },
                    ] as const
                  ).map((option) => {
                    const Icon = option.icon;
                    const active = settings.action_type === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => patch({ action_type: option.id })}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer border ${
                          active
                            ? 'bg-[#A92224] text-white border-[#A92224]'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {settings.action_type === 'install' && (
                  <p className="text-[11px] font-semibold text-slate-400 mt-2">
                    {isAr
                      ? 'الضغط يفتح نافذة تثبيت اطلبها على شاشة موبايل العميل، وعلى آيفون تظهر خطوات الإضافة للشاشة الرئيسية.'
                      : 'Tap opens the install prompt; on iPhone it shows Add to Home Screen steps.'}
                  </p>
                )}
              </td>
            </tr>
            {settings.action_type === 'link' && (
              <tr>
                <td className={rowLabel}>{isAr ? 'الرابط' : 'Link'}</td>
                <td className={rowCell}>
                  <input
                    className={inputCls}
                    dir="ltr"
                    value={settings.action_url}
                    onChange={(e) => patch({ action_url: e.target.value })}
                    placeholder="https://…"
                  />
                </td>
              </tr>
            )}
            {settings.action_type === 'file' && (
              <tr>
                <td className={rowLabel}>{isAr ? 'الملف' : 'File'}</td>
                <td className={rowCell}>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={(e) => onPickFile(e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-black cursor-pointer"
                    >
                      <FileUp className="w-4 h-4" />
                      {isAr ? 'رفع ملف' : 'Upload file'}
                    </button>
                    {settings.has_file && !removeFile && (
                      <>
                        <span className="text-xs font-bold text-slate-600" dir="auto">
                          {pendingFile ? pendingFile.name : settings.file_name}
                          {pendingFile ? (isAr ? ' (يُحفظ عند الضغط على حفظ)' : ' (saved on Save)') : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setRemoveFile(true);
                            setPendingFile(null);
                            patch({ has_file: false, file_name: '' });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 text-[11px] font-black cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {isAr ? 'حذف الملف' : 'Remove'}
                        </button>
                      </>
                    )}
                  </div>
                  <p className="text-[11px] font-semibold text-slate-400 mt-2">
                    {isAr
                      ? 'الرفع المباشر حتى 8 ميجابايت. ملف التطبيق الكامل أكبر من كده، فمكانه فعل «فتح رابط» برابط تنزيله.'
                      : 'Direct upload up to 8 MB. Larger files belong behind the link action.'}
                  </p>
                </td>
              </tr>
            )}
            <tr>
              <td className={rowLabel}>{isAr ? 'الظهور بعد' : 'Show after'}</td>
              <td className={rowCell}>
                <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                  <input
                    type="number"
                    min={0}
                    max={3600}
                    className={numCls}
                    value={settings.show_delay_seconds}
                    onChange={(e) => patch({ show_delay_seconds: Number(e.target.value) })}
                  />
                  {isAr ? 'ثانية من دخول العميل' : 'seconds after entry'}
                </div>
              </td>
            </tr>
            <tr>
              <td className={rowLabel}>{isAr ? 'بقاء الرسالة' : 'Message stays'}</td>
              <td className={rowCell}>
                <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                  <input
                    type="number"
                    min={0}
                    max={120}
                    className={numCls}
                    value={settings.message_seconds}
                    onChange={(e) => patch({ message_seconds: Number(e.target.value) })}
                  />
                  {isAr ? 'ثانية ثم تنكمش ويبقى الشكل الدائري' : 'seconds, then shrinks to the circle'}
                </div>
              </td>
            </tr>
            <tr>
              <td className={rowLabel}>{isAr ? 'الرجوع بعد القفل' : 'Return after close'}</td>
              <td className={rowCell}>
                <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                  <input
                    type="number"
                    min={0}
                    max={365}
                    className={numCls}
                    value={settings.reshow_after_days}
                    onChange={(e) => patch({ reshow_after_days: Number(e.target.value) })}
                  />
                  {isAr ? 'يوم — وصفر يعني لا تعود لمن قفلها' : 'days — zero means never return'}
                </div>
              </td>
            </tr>
            <tr>
              <td className={rowLabel}>{isAr ? 'جهة الظهور' : 'Side'}</td>
              <td className={rowCell}>
                <div className="flex gap-2">
                  {(
                    [
                      { id: 'left', label: isAr ? 'يسار الشاشة' : 'Left' },
                      { id: 'right', label: isAr ? 'يمين الشاشة' : 'Right' },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => patch({ side: option.id })}
                      className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer border ${
                        settings.side === option.id
                          ? 'bg-[#A92224] text-white border-[#A92224]'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#A92224] text-white text-sm font-black shadow disabled:opacity-60 cursor-pointer"
      >
        <Save className="w-4 h-4" />
        {saving ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : isAr ? 'حفظ الإعدادات' : 'Save settings'}
      </button>
    </div>
  );
}
