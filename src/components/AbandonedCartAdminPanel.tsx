import React, { useEffect, useState } from 'react';
import { ShoppingCart, Save } from 'lucide-react';
import { api } from '../lib/api.ts';

/** «السلة المتروكة» admin panel: settings, stats, saved carts log. */
export const AbandonedCartAdminPanel: React.FC<{ onNotify: (msg: string) => void }> = ({ onNotify }) => {
  const [settings, setSettings] = useState<any | null>(null);
  const [stats, setStats] = useState<any | null>(null);
  const [log, setLog] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const res = await api.getAdminAbandonedCart();
      setSettings(res.settings);
      setStats(res.stats);
      setLog(res.log || []);
    } catch {
      // Panel stays hidden if the API is unavailable.
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (!settings) return null;

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await api.updateAdminAbandonedCartSettings({ ...settings, ...patch });
      setSettings(res.settings);
      onNotify('تم حفظ إعدادات السلة المتروكة');
      void load();
    } catch {
      onNotify('تعذر حفظ إعدادات السلة المتروكة');
    } finally {
      setSaving(false);
    }
  };

  const numField = (label: string, key: string) => (
    <label className="block">
      <span className="text-[11px] font-bold text-slate-600">{label}</span>
      <input
        type="number"
        value={Number(settings[key] ?? 0)}
        onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
      />
    </label>
  );

  const stageLabel = (r: any) => {
    if (r.discount_status === 'redeemed') return 'خصم مستخدم';
    if (r.discount_status === 'offered') return 'خصم معروض';
    if (Number(r.stage) >= 2) return 'تذكير ثانٍ';
    if (Number(r.stage) >= 1) return 'تذكير أول';
    return 'في الانتظار';
  };

  return (
    <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#A92224] text-white flex items-center justify-center">
            <ShoppingCart className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">السلة المتروكة</h3>
            <p className="text-xs text-slate-500">
              {settings.is_enabled
                ? 'مفعّلة — السلة محفوظة والتذكيرات والخصم يعملون'
                : 'متوقفة — لن تُرسل أي تذكيرات أو خصومات'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save({ is_enabled: !settings.is_enabled })}
          className={`px-4 py-2.5 rounded-xl text-sm font-bold border ${
            settings.is_enabled
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
          }`}
        >
          {settings.is_enabled ? 'إيقاف السلة المتروكة' : 'تشغيل السلة المتروكة'}
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-4">
        {numField('تذكير أول (ساعة)', 'reminder1_hours')}
        {numField('تذكير ثانٍ (ساعة)', 'reminder2_hours')}
        {numField('الخصم بعد (يوم)', 'discount_days')}
        {numField('قيمة الخصم (ج.م)', 'discount_amount')}
        {numField('الخصم لسلة فوق (ج.م)', 'discount_min_subtotal')}
      </div>
      <button
        type="button"
        disabled={saving}
        onClick={() => void save({})}
        className="mt-3 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#A92224] text-white text-sm font-bold"
      >
        <Save className="w-4 h-4" /> حفظ الإعدادات
      </button>

      {stats && (
        <div className="grid grid-cols-3 lg:grid-cols-6 gap-3 mt-4">
          {[
            ['سلال محفوظة', stats.active_carts],
            ['تذكير أول', stats.reminder1_sent],
            ['تذكير ثانٍ', stats.reminder2_sent],
            ['خصومات معروضة', stats.discounts_offered],
            ['خصومات مستخدمة', stats.discounts_redeemed],
            ['كل السلال', stats.carts],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl bg-slate-50 border border-slate-200/70 px-3 py-2.5 text-center">
              <p className="text-[11px] font-bold text-slate-500">{label}</p>
              <p className="text-lg font-black text-slate-900">{Number(value || 0)}</p>
            </div>
          ))}
        </div>
      )}

      {log.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
          <table className="w-full text-sm" dir="rtl">
            <thead>
              <tr className="bg-slate-100 text-slate-700">
                {['العميل', 'الأصناف', 'الإجمالي', 'الحالة', 'الخصم', 'آخر تحديث'].map((h) => (
                  <th key={h} className="border border-slate-200 px-3 py-2 font-extrabold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {log.slice(0, 50).map((r: any, i: number) => (
                <tr key={r.customer_id} className={i % 2 ? 'bg-slate-50' : 'bg-white'}>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{r.customer_name || r.customer_id}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.item_count || 0)}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.subtotal || 0)} ج.م</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{stageLabel(r)}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                    {Number(r.discount_amount || 0) > 0 ? `${Number(r.discount_amount)} ج.م` : '—'}
                  </td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{String(r.updated_at || '').slice(0, 16)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
