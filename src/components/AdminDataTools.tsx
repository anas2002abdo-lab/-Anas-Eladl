import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Upload, Trash2, X, AlertTriangle } from 'lucide-react';
import { apiUrl } from '../lib/apiBase.ts';

// Export / import / clear bar shown on every admin page (super admin only).
// Clear always downloads the Excel export first, then asks for the exact
// confirmation phrase before anything is deleted.
async function postJson(url: string, body: unknown): Promise<any> {
  const res = await fetch(apiUrl(url), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالخادم');
  return data;
}

export function AdminDataTools({
  section,
  label,
  onNotify,
  onRefresh,
}: {
  section: string;
  label: string;
  onNotify: (msg: string) => void;
  onRefresh?: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function downloadExport(): Promise<boolean> {
    const res = await fetch(apiUrl(`/api/admin/data-tools/${section}/export.xlsx`), {
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'فشل تصدير الإكسل');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `otlobha-${section}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    return true;
  }

  async function handleExport() {
    setBusy('export');
    try {
      await downloadExport();
      onNotify(`تم تصدير بيانات «${label}» إلى إكسل بالعربي`);
    } catch (err: any) {
      onNotify(err?.message || 'فشل التصدير');
    } finally {
      setBusy('');
    }
  }

  async function handleImportFile(file: File) {
    setBusy('import');
    try {
      const bytes = await file.arrayBuffer();
      const wb = XLSX.read(bytes, { type: 'array' });
      // The meta sheet maps each Arabic sheet name back to its table.
      const sheetToTable: Record<string, string> = {};
      const meta = wb.Sheets['بيانات الصفحة'];
      if (meta) {
        const rows = XLSX.utils.sheet_to_json<unknown[]>(meta, { header: 1, defval: '' });
        for (const row of rows) {
          if (row[0] && row[1] && String(row[0]) !== 'اسم الشيت') sheetToTable[String(row[0])] = String(row[1]);
        }
      }
      const sheets: Record<string, Array<Record<string, unknown>>> = {};
      for (const name of wb.SheetNames) {
        if (name === 'بيانات الصفحة') continue;
        const table = sheetToTable[name];
        if (!table) continue;
        sheets[table] = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' }) as Array<Record<string, unknown>>;
      }
      if (!Object.keys(sheets).length) throw new Error('الشيت ده مش من تصدير الصفحة دي، ارفع ملف إكسل اتصدّر منها قبل كده');
      const result: any = await postJson(`/api/admin/data-tools/${section}/import`, { sheets });
      onNotify(`تم استيراد ${result.imported} صف إلى «${label}»${result.failed ? `، وفشل ${result.failed} صف` : ''}`);
      await onRefresh?.();
    } catch (err: any) {
      onNotify(err?.message || 'فشل الاستيراد');
    } finally {
      setBusy('');
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function handleClear() {
    if (confirmText.trim() !== 'مسح البيانات') return;
    setBusy('clear');
    try {
      // Auto-export first: the Excel copy is downloaded before any delete.
      await downloadExport();
      const result: any = await postJson(`/api/admin/data-tools/${section}/clear`, {
        confirm: 'مسح البيانات',
        export_ack: true,
      });
      const total = Object.values(result.deleted || {}).reduce((a: number, b: any) => a + Number(b || 0), 0);
      onNotify(`تم تصدير نسخة إكسل ومسح ${total} صف من «${label}»، والمساحة فضيت`);
      setClearOpen(false);
      setConfirmText('');
      await onRefresh?.();
    } catch (err: any) {
      onNotify(err?.message || 'فشل مسح البيانات');
    } finally {
      setBusy('');
    }
  }

  const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors disabled:opacity-50';

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5" dir="rtl">
      <span className="text-xs font-black text-slate-700">بيانات «{label}»:</span>
      <button type="button" disabled={Boolean(busy)} onClick={handleExport} className={`${btn} border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}>
        <Download className="w-3.5 h-3.5" /> تصدير إلى إكسل
      </button>
      <button type="button" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()} className={`${btn} border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100`}>
        <Upload className="w-3.5 h-3.5" /> استيراد من إكسل
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
        }}
      />
      <button type="button" disabled={Boolean(busy)} onClick={() => setClearOpen(true)} className={`${btn} border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100`}>
        <Trash2 className="w-3.5 h-3.5" /> مسح البيانات
      </button>
      {busy && <span className="text-xs text-slate-500">جاري التنفيذ...</span>}

      {clearOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-start justify-between">
              <h3 className="flex items-center gap-2 text-base font-black text-rose-700">
                <AlertTriangle className="w-5 h-5" /> مسح بيانات «{label}»
              </h3>
              <button type="button" onClick={() => setClearOpen(false)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="إغلاق">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="mb-3 text-sm leading-relaxed text-slate-700">
              هيتمسح كل معلومات الصفحة دي من قاعدة البيانات عشان المساحة تفضى، ومش هترجع إلا من نسخة الإكسل.
              قبل المسح على طول هنزّل لك نسخة إكسل بالعربي تلقائيًا، وتقدر ترجعها أي وقت بزرار «استيراد من إكسل».
            </p>
            <label className="mb-2 block text-xs font-bold text-slate-700">اكتب «مسح البيانات» للتأكيد:</label>
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              className="mb-4 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              placeholder="مسح البيانات"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={confirmText.trim() !== 'مسح البيانات' || busy === 'clear'}
                onClick={handleClear}
                className="flex-1 rounded-lg bg-rose-600 px-4 py-2 text-sm font-black text-white hover:bg-rose-700 disabled:opacity-40"
              >
                تصدير ثم مسح نهائي
              </button>
              <button type="button" onClick={() => setClearOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
