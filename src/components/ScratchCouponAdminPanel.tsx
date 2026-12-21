import React, { useEffect, useState } from 'react';
import { Ticket, Save, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';

/** «كوبون الخدش» admin panel: prizes, probabilities, limits, budget cap. */
export const ScratchCouponAdminPanel: React.FC<{ onNotify: (msg: string) => void }> = ({ onNotify }) => {
  const [settings, setSettings] = useState<any | null>(null);
  const [stats, setStats] = useState<any | null>(null);
  const [log, setLog] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const res = await api.getAdminScratchCoupons();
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
      const res = await api.updateAdminScratchCouponSettings({ ...settings, ...patch });
      setSettings(res.settings);
      onNotify('تم حفظ إعدادات كوبون الخدش');
      void load();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ إعدادات كوبون الخدش');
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

  const prizes: any[] = Array.isArray(settings.prizes) ? settings.prizes : [];
  const totalWeight = prizes.reduce((s, p) => s + Number(p.weight || 0), 0);
  const setPrize = (idx: number, patch: Record<string, unknown>) => {
    const next = prizes.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    setSettings({ ...settings, prizes: next });
  };

  const statusLabel = (r: any) => {
    if (r.status === 'scratched') return 'اتخدش';
    if (r.status === 'expired') return 'منتهي';
    return 'لسه ما اتخدش';
  };

  return (
    <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#A92224] text-white flex items-center justify-center">
            <Ticket className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">كوبون الخدش</h3>
            <p className="text-xs text-slate-500">
              {settings.is_enabled
                ? `مفعّل — العميل يخدش الكوبون بمفاتيحه وتظهر له الجائزة. المصروف من السقف: ${Number(settings.spent_budget || 0)} من ${Number(settings.budget_cap || 0) || 'بلا سقف'} ج.م`
                : 'متوقف — لن تصدر كوبونات خدش جديدة'}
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
          {settings.is_enabled ? 'إيقاف كوبون الخدش' : 'تشغيل كوبون الخدش'}
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        {numField('مفاتيح الكوبون الواحد', 'keys_per_card')}
        {numField('الحد اليومي للعميل (0 = بلا حد)', 'max_cards_per_customer_per_day')}
        {numField('سقف التكلفة الكلي (ج.م، 0 = بلا سقف)', 'budget_cap')}
        {numField('صلاحية الكوبون (يوم)', 'validity_days')}
      </div>

      <button
        type="button"
        disabled={saving}
        onClick={() => void save({ allow_sharing: settings.allow_sharing === false })}
        className={`mt-3 px-4 py-2.5 rounded-xl text-sm font-bold border ${
          settings.allow_sharing === false
            ? 'bg-slate-50 text-slate-700 border-slate-200'
            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
        }`}
      >
        {settings.allow_sharing === false
          ? 'مشاركة رمز الهدية مع صديق: متوقفة — اضغط للتشغيل'
          : 'مشاركة رمز الهدية مع صديق: شغالة — العميل يستخدمه أو يهديه، مرة واحدة بس'}
      </button>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full text-sm" dir="rtl">
          <thead>
            <tr className="bg-slate-100 text-slate-700">
              {['الجائزة', 'النوع', 'القيمة', 'أقصى خصم', 'الاحتمال', 'الكمية الكلية', 'حد أدنى للطلب', ''].map((h) => (
                <th key={h} className="border border-slate-200 px-3 py-2 font-extrabold whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {prizes.map((p, i) => (
              <tr key={i} className={i % 2 ? 'bg-slate-50' : 'bg-white'}>
                <td className="border border-slate-200 px-2 py-1.5">
                  <input
                    value={String(p.name_ar || '')}
                    onChange={(e) => setPrize(i, { name_ar: e.target.value })}
                    className="w-32 rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-bold"
                  />
                </td>
                <td className="border border-slate-200 px-2 py-1.5">
                  <select
                    value={String(p.discount_type || 'fixed')}
                    onChange={(e) => setPrize(i, { discount_type: e.target.value })}
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-bold"
                  >
                    <option value="fixed">مبلغ ثابت</option>
                    <option value="percentage">نسبة %</option>
                  </select>
                </td>
                {(['discount_value', 'max_discount', 'weight', 'total_quantity', 'min_order_amount'] as const).map((key) => (
                  <td key={key} className="border border-slate-200 px-2 py-1.5 whitespace-nowrap">
                    <input
                      type="number"
                      value={Number(p[key] ?? 0)}
                      onChange={(e) => setPrize(i, { [key]: Number(e.target.value) })}
                      className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-bold"
                    />
                    {key === 'weight' && totalWeight > 0 && (
                      <span className="mr-1 text-[11px] font-bold text-slate-500">
                        ({Math.round((Number(p.weight || 0) / totalWeight) * 100)}%)
                      </span>
                    )}
                  </td>
                ))}
                <td className="border border-slate-200 px-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, prizes: prizes.filter((_, j) => j !== i) })}
                    className="text-rose-600 hover:text-rose-800"
                    aria-label="حذف الجائزة"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] font-bold text-slate-500">
        الاحتمال وزن نسبي: كل ما الوزن يكبر فرصة الجائزة تكبر. الكمية الكلية 0 يعني بلا حد، وسقف التكلفة بيوقف إصدار كوبونات جديدة لما المصروف يوصله.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save({})}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#A92224] text-white text-sm font-bold"
        >
          <Save className="w-4 h-4" /> حفظ الإعدادات والجوائز
        </button>
        <button
          type="button"
          onClick={() =>
            setSettings({
              ...settings,
              prizes: [
                ...prizes,
                { name_ar: 'خصم 5 ج.م', discount_type: 'fixed', discount_value: 5, max_discount: 5, weight: 10, total_quantity: 0, min_order_amount: 0 },
              ],
            })
          }
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-700"
        >
          <Plus className="w-4 h-4" /> إضافة جائزة
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-3 lg:grid-cols-6 gap-3 mt-4">
          {[
            ['كوبونات صادرة', stats.cards],
            ['اتخدشت', stats.scratched],
            ['لسه ما اتخدشت', stats.issued],
            ['كوبونات مستخدمة', stats.coupons_used],
            ['مفاتيح مصروفة', stats.keys_spent],
            ['تكلفة تقديرية (ج.م)', stats.estimated_cost],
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
                {['العميل', 'الجائزة', 'الحالة', 'المفاتيح', 'التكلفة', 'تاريخ الإصدار'].map((h) => (
                  <th key={h} className="border border-slate-200 px-3 py-2 font-extrabold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {log.slice(0, 50).map((r: any, i: number) => (
                <tr key={r.id} className={i % 2 ? 'bg-slate-50' : 'bg-white'}>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{r.customer_name || 'عميل'}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{r.prize_name_ar}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{statusLabel(r)}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.keys_spent || 0)}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.estimated_cost || 0)} ج.م</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{String(r.issued_at || '').slice(0, 16)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
