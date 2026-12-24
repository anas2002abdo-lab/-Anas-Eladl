import React, { useCallback, useEffect, useState } from 'react';
import { apiUrl } from '../lib/apiBase.ts';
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
  net_amount?: number;
  service_jobs_count?: number;
  cargo_jobs_count?: number;
};

const money = (n: number) => `${Number(n || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 })} ج.م`;

// مسطرة واضحة: كل عنوان وكل قيمة في خانة لوحدها بحدود وفواصل.
const thClass = 'border border-slate-700 bg-slate-900 px-3 py-3 text-center align-middle text-[13px] font-black leading-5 text-white whitespace-nowrap';
const tdClass = 'border border-slate-200 px-3 py-3 text-center align-middle whitespace-nowrap';
const sectionClass = 'rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-5';
const sectionTitleClass = 'mb-3 flex items-center gap-2 text-base font-black text-slate-900';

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
  const res = await fetch(apiUrl(url), {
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
  const [confirmRow, setConfirmRow] = useState<{ type: 'captain' | 'merchant' | 'service_provider'; row: PartyRow } | null>(null);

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
  const providerMessage = (row: PartyRow) =>
    `أهلًا ${row.name}، معاك إدارة اطلبها. حساب ورديتك: اشتغلت ${row.orders_count} شغلانة بإجمالي ${money(row.gross_amount)}، عمولة المنصة ${money(row.commission_amount)}، وصافيك ${money(row.net_amount ?? row.gross_amount - row.commission_amount)}. من فضلك توجّه إلى مقر إدارة اطلبها لتسوية الوردية. شكرًا ليك.`;
  const merchantMessage = (row: PartyRow) => {
    const due = Number((row.cash_amount + row.network_amount).toFixed(2));
    return `أهلًا ${row.name}، معاك إدارة اطلبها. ليك عند إدارة اطلبها ${money(due)} عن وردية النهاردة (${row.orders_count} طلب، بعد خصم عمولة المنصة ${money(row.commission_amount)}). هيتم إرسالهم ليك عبر الشبكة (فودافون كاش / إنستاباي) أو كاش مع أحد مندوبينا. شكرًا لشراكتك مع اطلبها.`;
  };

  const phoneButtons = (type: 'captain' | 'merchant' | 'service_provider', row: PartyRow) => {
    const wa = whatsappNumber(row.phone);
    const message = type === 'captain' ? captainMessage(row) : type === 'service_provider' ? providerMessage(row) : merchantMessage(row);
    return (
      <div className="grid min-w-[150px] grid-cols-1 gap-2">
        <a
          href={row.phone ? `tel:${row.phone}` : undefined}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-black shadow-sm transition ${row.phone ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50' : 'border-slate-100 text-slate-300 pointer-events-none'}`}
          title={row.phone || 'لا يوجد رقم'}
        >
          <Phone className="h-4 w-4 shrink-0" /> {row.phone || 'رقم'}
        </a>
        <a
          href={wa ? `https://wa.me/${wa}?text=${encodeURIComponent(message)}` : undefined}
          target="_blank"
          rel="noreferrer"
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-black shadow-sm transition ${wa ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-slate-100 text-slate-300 pointer-events-none'}`}
        >
          <MessageCircle className="h-4 w-4 shrink-0" /> واتساب
        </a>
      </div>
    );
  };

  const partyTable = (type: 'captain' | 'merchant' | 'service_provider', title: string, rows: PartyRow[]) => (
    <section className={sectionClass}>
      <h4 className={sectionTitleClass}>{title}</h4>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center text-sm font-bold text-slate-500">
          لا توجد طلبات غير مسوّاة في هذه الوردية.
        </p>
      ) : (
        <>
          <p className="mb-2 text-[11px] font-bold text-slate-400 sm:hidden">اسحب الجدول أفقيًا لعرض جميع الخانات</p>
          <div className="overflow-x-auto rounded-xl border border-slate-300">
            <table className="w-full min-w-[1020px] border-collapse text-[13px] tabular-nums">
              <thead>
                <tr>
                  <th className={thClass}>{type === 'captain' ? 'المندوب' : type === 'service_provider' ? 'الصنايعي' : 'التاجر'}</th>
                  <th className={thClass}>{type === 'service_provider' ? 'إجمالي الشغل' : 'إجمالي المبيعات'}</th>
                  <th className={thClass}>عمولة المنصة</th>
                  <th className={thClass}>{type === 'captain' ? 'النقد بحوزته' : type === 'service_provider' ? 'العمولة المستحقة' : 'النقد المستحق'}</th>
                  {type === 'service_provider' ? (
                    <th className={thClass}>صافي الصنايعي</th>
                  ) : (
                    <th className={thClass}>التحويلات</th>
                  )}
                  <th className={thClass}>{type === 'service_provider' ? 'عدد الشغلانات' : 'عدد الطلبات'}</th>
                  <th className={thClass}>التسوية</th>
                  <th className={thClass}>{type === 'captain' ? 'رقم المندوب' : type === 'service_provider' ? 'رقم الصنايعي' : 'رقم التاجر'}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="bg-white even:bg-slate-50 hover:bg-amber-50">
                    <td className={`${tdClass} text-start text-sm font-black text-slate-900`}>{row.name}</td>
                    <td className={`${tdClass} font-bold text-slate-800`}>{money(row.gross_amount)}</td>
                    <td className={`${tdClass} font-black text-teal-700`}>{money(row.commission_amount)}</td>
                    <td className={`${tdClass} font-black text-slate-900`}>{money(row.cash_amount)}</td>
                    <td className={`${tdClass} font-bold text-slate-800`}>{money(type === 'service_provider' ? (row.net_amount ?? row.gross_amount - row.commission_amount) : row.network_amount)}</td>
                    <td className={`${tdClass} text-sm font-black text-slate-900`}>{row.orders_count}</td>
                    <td className={tdClass}>
                      <button
                        type="button"
                        disabled={settling === row.id}
                        onClick={() => setConfirmRow({ type, row })}
                        className="inline-flex min-w-[104px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-black text-white shadow-sm transition hover:bg-orange-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" /> تسوية
                      </button>
                    </td>
                    <td className={tdClass}>{phoneButtons(type, row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );

  const totals = data?.totals || { orders_count: 0, gross_amount: 0, commission_amount: 0, cash_amount: 0, network_amount: 0 };
  const operations: any[] = data?.operations || [];

  const totalCards = [
    { label: 'طلبات اليوم', value: String(totals.orders_count), accent: 'text-slate-900' },
    { label: 'إجمالي المبيعات', value: money(totals.gross_amount), accent: 'text-slate-900' },
    { label: 'عمولة المنصة', value: money(totals.commission_amount), accent: 'text-teal-700' },
    { label: 'النقد المستلم', value: money(totals.cash_amount), accent: 'text-slate-900' },
    { label: 'التحويلات', value: money(totals.network_amount), accent: 'text-slate-900' },
  ];

  return (
    <div className="space-y-4 sm:space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      <section className={sectionClass}>
        <h3 className="text-lg font-black text-slate-900">الوردية اليومية</h3>
        <p className="mt-1 text-[13px] leading-6 text-slate-500">
          حدّد فترة الوردية (24 ساعة) لعرض مبيعات المندوبين والتجار وحساب الصنايعية (اشتغل بكام وعمولة المنصة منه كام وصافيه كام) والنقد والتحويلات، وتسوية كل حساب.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="block text-[13px] font-black text-slate-700">
            من
            <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 shadow-sm focus:border-orange-500 focus:outline-none" />
          </label>
          <label className="block text-[13px] font-black text-slate-700">
            إلى
            <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 shadow-sm focus:border-orange-500 focus:outline-none" />
          </label>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-black text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50 sm:w-auto">
            <RefreshCw className="h-4 w-4 shrink-0" /> {loading ? 'جاري التحميل...' : 'عرض الوردية'}
          </button>
        </div>
      </section>

      <section className={sectionClass}>
        <h4 className={sectionTitleClass}>إجمالي الوردية</h4>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {totalCards.map((card, index) => (
            <div
              key={card.label}
              className={`rounded-xl border border-slate-200 bg-slate-50 px-3 py-4 text-center shadow-sm ${index === totalCards.length - 1 ? 'col-span-2 lg:col-span-1' : ''}`}
            >
              <div className="min-h-[40px] text-[12px] font-black leading-5 text-slate-500">{card.label}</div>
              <div className={`mt-1 text-lg font-black tabular-nums ${card.accent}`}>{card.value}</div>
            </div>
          ))}
        </div>
      </section>

      {partyTable('captain', 'المندوبون', data?.captains || [])}
      {partyTable('merchant', 'التجار', data?.merchants || [])}
      {partyTable('service_provider', 'الصنايعية', data?.service_providers || [])}

      <section className={sectionClass}>
        <h4 className={sectionTitleClass}>سجل العمليات</h4>
        {isSuperAdmin && (
          <AdminDataTools section="daily_shift" label="سجل عمليات الوردية اليومية" onNotify={onNotify} onRefresh={load} />
        )}
        {operations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center text-sm font-bold text-slate-500">
            لا توجد تسويات مسجلة بعد.
          </p>
        ) : (
          <>
            <p className="mb-2 text-[11px] font-bold text-slate-400 sm:hidden">اسحب الجدول أفقيًا لعرض جميع الخانات</p>
            <div className="overflow-x-auto rounded-xl border border-slate-300">
              <table className="w-full min-w-[1180px] border-collapse text-[13px] tabular-nums">
                <thead>
                  <tr>
                    <th className={thClass}>الاسم</th>
                    <th className={thClass}>النوع</th>
                    <th className={thClass}>الطلبات</th>
                    <th className={thClass}>إجمالي الشغل</th>
                    <th className={thClass}>عمولة المنصة</th>
                    <th className={thClass}>النقد</th>
                    <th className={thClass}>التحويلات</th>
                    <th className={thClass}>فترة الوردية</th>
                    <th className={thClass}>المسؤول</th>
                    <th className={thClass}>وقت التسوية</th>
                  </tr>
                </thead>
                <tbody>
                  {operations.map((op) => (
                    <tr key={op.id} className="bg-white even:bg-slate-50 hover:bg-amber-50">
                      <td className={`${tdClass} text-start font-black text-slate-900`}>{op.party_name}</td>
                      <td className={`${tdClass} font-bold`}>{op.party_type === 'captain' ? 'مندوب' : op.party_type === 'service_provider' ? 'صنايعي' : 'تاجر'}</td>
                      <td className={`${tdClass} font-black`}>{op.orders_count}</td>
                      <td className={`${tdClass} font-bold`}>{money(op.gross_amount)}</td>
                      <td className={`${tdClass} font-black text-teal-700`}>{money(op.commission_amount)}</td>
                      <td className={`${tdClass} font-bold`}>{money(op.cash_amount)}</td>
                      <td className={`${tdClass} font-bold`}>{money(op.network_amount)}</td>
                      <td className={`${tdClass} min-w-[190px] whitespace-normal leading-5 text-slate-600`}>{op.period_start} ← {op.period_end}</td>
                      <td className={`${tdClass} font-bold`}>{op.settled_by}</td>
                      <td className={`${tdClass} text-slate-600`}>{op.created_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {confirmRow && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="mb-3 text-base font-black text-slate-900">تسوية {confirmRow.row.name}</h3>
            <p className="mb-4 text-sm leading-relaxed text-slate-700">
              سيتم تسوية {confirmRow.row.orders_count} طلب من هذه الوردية: إجمالي المبيعات {money(confirmRow.row.gross_amount)}،
              عمولة المنصة {money(confirmRow.row.commission_amount)}، النقد {money(confirmRow.row.cash_amount)}،
              التحويلات {money(confirmRow.row.network_amount)}. بعد التسوية تُصفَّر أرقامه في الوردية وتُسجَّل العملية في سجل العمليات.
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={Boolean(settling)} onClick={() => void settle()} className="flex-1 rounded-xl bg-orange-600 px-4 py-3 text-sm font-black shadow-sm text-white hover:bg-orange-700 disabled:opacity-40">
                تأكيد التسوية
              </button>
              <button type="button" onClick={() => setConfirmRow(null)} className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-black text-slate-700 hover:bg-slate-50">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
