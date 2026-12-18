import React, { useCallback, useEffect, useState } from 'react';
import { Phone, MessageCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { AdminDataTools } from './AdminDataTools.tsx';

// الوردية اليومية: captains/merchants tables for a chosen 24h period,
// settle buttons (with confirmation), phone buttons (call or WhatsApp
// with a ready message), totals, and the operations log with the same
// Excel export/import/clear buttons as every other admin page.

type PartyRow = {
  id: string;
  name: string;
  phone: string;
  orders_count: number;
  gross_amount: number;
  commission_amount: number;
  cash_amount: number;
  network_amount: number;
};

const money = (n: number) => `${Number(n || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 })} ج.م`;

function localInputValue(d: Date): string {
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function whatsappNumber(phone: string): string {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `20${digits.slice(1)}`;
  return digits;
}

async function fetchJson(url: string, options?: RequestInit): Promise<any> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالخادم');
  return data;
}

export const DailyShiftSection: React.FC<{
  isAr: boolean;
  isSuperAdmin: boolean;
  onNotify: (msg: string) => void;
  onRefreshOverview: () => Promise<void>;
}> = ({ isAr, isSuperAdmin, onNotify, onRefreshOverview }) => {
  const [from, setFrom] = useState(() => localInputValue(new Date(Date.now() - 24 * 60 * 60 * 1000)));
  const [to, setTo] = useState(() => localInputValue(new Date()));
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [settling, setSettling] = useState('');
  const [confirmRow, setConfirmRow] = useState<{ type: 'captain' | 'merchant'; row: PartyRow } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
      });
      setData(await fetchJson(`/api/admin/daily-shift?${qs.toString()}`));
    } catch (err: any) {
      onNotify(err?.message || 'فشل تحميل الوردية اليومية');
    } finally {
      setLoading(false);
    }
  }, [from, to, onNotify]);

  useEffect(() => {
    void load();
    // Load once on open; period changes apply with the refresh button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const settle = async () => {
    if (!confirmRow) return;
    setSettling(confirmRow.row.id);
    try {
      await fetchJson('/api/admin/daily-shift/settle', {
        method: 'POST',
        body: JSON.stringify({
          party_type: confirmRow.type,
          party_id: confirmRow.row.id,
          from: new Date(from).toISOString(),
          to: new Date(to).toISOString(),
          confirm: true,
        }),
      });
      onNotify(`تمت تسوية ${confirmRow.row.name} واتصفرت ورديته، واتسجلت في سجل العمليات`);
      setConfirmRow(null);
      await Promise.all([load(), onRefreshOverview()]);
    } catch (err: any) {
      onNotify(err?.message || 'فشلت التسوية');
    } finally {
      setSettling('');
    }
  };

  const captainMessage = (row: PartyRow) =>
    `أهلًا ${row.name}، معاك إدارة اطلبها. من فضلك توجّه إلى مقر إدارة اطلبها لتسوية الوردية اليومية. الكاش اللي معاك من الوردية ${money(row.cash_amount)} من ${row.orders_count} أوردر. شكرًا ليك.`;
  const merchantMessage = (row: PartyRow) => {
    const due = Number((row.cash_amount + row.network_amount).toFixed(2));
    return `أهلًا ${row.name}، معاك إدارة اطلبها. ليك عند إدارة اطلبها ${money(due)} عن وردية النهاردة (${row.orders_count} طلب، بعد خصم عمولة المنصة ${money(row.commission_amount)}). هيتم إرسالهم ليك عبر الشبكة (فودافون كاش / إنستاباي) أو كاش مع أحد مندوبينا. شكرًا لشراكتك مع اطلبها.`;
  };

  const phoneButtons = (type: 'captain' | 'merchant', row: PartyRow) => {
    const wa = whatsappNumber(row.phone);
    const message = type === 'captain' ? captainMessage(row) : merchantMessage(row);
    return (
      <div className="flex items-center gap-1.5">
        <a
          href={row.phone ? `tel:${row.phone}` : undefined}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold ${row.phone ? 'border-slate-200 hover:bg-slate-50 text-slate-700' : 'border-slate-100 text-slate-300 pointer-events-none'}`}
          title={row.phone || 'لا يوجد رقم'}
        >
          <Phone className="w-3.5 h-3.5" /> {row.phone || 'رقم'}
        </a>
        <a
          href={wa ? `https://wa.me/${wa}?text=${encodeURIComponent(message)}` : undefined}
          target="_blank"
          rel="noreferrer"
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold ${wa ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-slate-100 text-slate-300 pointer-events-none'}`}
        >
          <MessageCircle className="w-3.5 h-3.5" /> واتساب
        </a>
      </div>
    );
  };

  const partyTable = (type: 'captain' | 'merchant', title: string, rows: PartyRow[]) => (
    <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
      <h4 className="text-sm font-bold text-slate-900 mb-3">{title}</h4>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">مفيش أوردرات غير متسوية في فترة الوردية دي.</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 text-start">{type === 'captain' ? 'الكابتن' : 'التاجر'}</th>
              <th className="py-2 text-end">اشتغل بكم</th>
              <th className="py-2 text-end">عمولتنا</th>
              <th className="py-2 text-end">{type === 'captain' ? 'الكاش اللي معاه' : 'الكاش اللي ليه'}</th>
              <th className="py-2 text-end">الشبكة اللي ليه</th>
              <th className="py-2 text-end">عدد الأوردرات</th>
              <th className="py-2 text-end">التسوية</th>
              <th className="py-2 text-end">{type === 'captain' ? 'رقم الكابتن' : 'رقم التاجر'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="py-2.5 font-semibold text-slate-900">{row.name}</td>
                <td className="py-2.5 text-end">{money(row.gross_amount)}</td>
                <td className="py-2.5 text-end text-teal-700 font-semibold">{money(row.commission_amount)}</td>
                <td className="py-2.5 text-end font-semibold">{money(row.cash_amount)}</td>
                <td className="py-2.5 text-end">{money(row.network_amount)}</td>
                <td className="py-2.5 text-end">{row.orders_count}</td>
                <td className="py-2.5 text-end">
                  <button
                    type="button"
                    disabled={settling === row.id}
                    onClick={() => setConfirmRow({ type, row })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-lg disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> تسوية
                  </button>
                </td>
                <td className="py-2.5">
                  <div className="flex justify-end">{phoneButtons(type, row)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  const totals = data?.totals || { orders_count: 0, gross_amount: 0, commission_amount: 0, cash_amount: 0, network_amount: 0 };
  const operations: any[] = data?.operations || [];

  return (
    <div className="space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">الوردية اليومية</h3>
          <p className="text-xs text-slate-500 mt-1">
            حدد الوردية من امتى لامتى (24 ساعة)، وهتشوف الكباتن والتجار اشتغلوا بكم وعمولتنا والكاش والشبكة، وتسوّي كل واحد بزرار التسوية.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold text-slate-700">
            من
            <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </label>
          <label className="text-xs font-bold text-slate-700">
            إلى
            <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 block px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </label>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold rounded-lg disabled:opacity-50">
            <RefreshCw className="w-4 h-4" /> {loading ? 'جاري التحميل...' : 'عرض الوردية'}
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
        <h4 className="text-sm font-bold text-slate-900 mb-3">إجمالي الوردية</h4>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 text-end">عدد أوردرات النهاردة</th>
              <th className="py-2 text-end">اشتغلنا بكم</th>
              <th className="py-2 text-end">كسبنا كم من العمولات</th>
              <th className="py-2 text-end">الكاش اللي جالنا</th>
              <th className="py-2 text-end">الشبكة اللي جالنا (فودافون كاش / إنستاباي)</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr>
              <td className="py-2.5 text-end font-bold text-slate-900">{totals.orders_count}</td>
              <td className="py-2.5 text-end">{money(totals.gross_amount)}</td>
              <td className="py-2.5 text-end text-teal-700 font-bold">{money(totals.commission_amount)}</td>
              <td className="py-2.5 text-end font-semibold">{money(totals.cash_amount)}</td>
              <td className="py-2.5 text-end font-semibold">{money(totals.network_amount)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {partyTable('captain', 'الكباتن', data?.captains || [])}
      {partyTable('merchant', 'التجار', data?.merchants || [])}

      <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
        <h4 className="text-sm font-bold text-slate-900 mb-3">سجل العمليات</h4>
        {isSuperAdmin && (
          <AdminDataTools section="daily_shift" label="سجل عمليات الوردية اليومية" onNotify={onNotify} onRefresh={load} />
        )}
        {operations.length === 0 ? (
          <p className="text-xs text-slate-500">لسة مفيش تسويات متسجلة.</p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">الاسم</th>
                <th className="py-2 text-start">النوع</th>
                <th className="py-2 text-end">الأوردرات</th>
                <th className="py-2 text-end">الإجمالي</th>
                <th className="py-2 text-end">العمولة</th>
                <th className="py-2 text-end">الكاش</th>
                <th className="py-2 text-end">الشبكة</th>
                <th className="py-2 text-start">فترة الوردية</th>
                <th className="py-2 text-start">سوّاها</th>
                <th className="py-2 text-start">وقت التسوية</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {operations.map((op) => (
                <tr key={op.id}>
                  <td className="py-2.5 font-semibold text-slate-900">{op.party_name}</td>
                  <td className="py-2.5">{op.party_type === 'captain' ? 'كابتن' : 'تاجر'}</td>
                  <td className="py-2.5 text-end">{op.orders_count}</td>
                  <td className="py-2.5 text-end">{money(op.gross_amount)}</td>
                  <td className="py-2.5 text-end text-teal-700">{money(op.commission_amount)}</td>
                  <td className="py-2.5 text-end">{money(op.cash_amount)}</td>
                  <td className="py-2.5 text-end">{money(op.network_amount)}</td>
                  <td className="py-2.5 text-slate-500">{op.period_start} ← {op.period_end}</td>
                  <td className="py-2.5">{op.settled_by}</td>
                  <td className="py-2.5 text-slate-500">{op.created_at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmRow && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="mb-3 text-base font-black text-slate-900">تسوية {confirmRow.row.name}</h3>
            <p className="mb-4 text-sm leading-relaxed text-slate-700">
              هيتسوى {confirmRow.row.orders_count} أوردر من الوردية دي: إجمالي {money(confirmRow.row.gross_amount)}،
              عمولتنا {money(confirmRow.row.commission_amount)}، كاش {money(confirmRow.row.cash_amount)}،
              شبكة {money(confirmRow.row.network_amount)}. بعد التسوية أرقامه هتصفر في الوردية وتتسجل العملية في سجل العمليات.
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={Boolean(settling)} onClick={() => void settle()} className="flex-1 rounded-lg bg-orange-600 px-4 py-2 text-sm font-black text-white hover:bg-orange-700 disabled:opacity-40">
                تأكيد التسوية
              </button>
              <button type="button" onClick={() => setConfirmRow(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
