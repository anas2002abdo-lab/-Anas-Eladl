import React, { useEffect, useState } from 'react';
import { Radar, Save } from 'lucide-react';
import { api } from '../lib/api.ts';

/** «رادار اطلبها – تحدي المفتاح» admin panel: settings, stats, detailed log. */
export const RadarAdminPanel: React.FC<{ onNotify: (msg: string) => void }> = ({ onNotify }) => {
  const [settings, setSettings] = useState<any | null>(null);
  const [stats, setStats] = useState<any | null>(null);
  const [log, setLog] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const res = await api.getAdminRadar();
      setSettings(res.settings);
      setStats(res.stats);
      setLog(res.log || []);
    } catch {
      // Panel stays hidden if radar API is unavailable.
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (!settings) return null;

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await api.updateAdminRadarSettings({ ...settings, ...patch });
      setSettings(res.settings);
      onNotify('تم حفظ إعدادات رادار تحدي المفتاح');
      void load();
    } catch {
      onNotify('تعذر حفظ إعدادات الرادار');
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

  return (
    <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#A92224] text-white flex items-center justify-center">
            <Radar className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">رادار اطلبها – تحدي المفتاح</h3>
            <p className="text-xs text-slate-500">
              {settings.is_enabled ? 'مفعّل ويعمل' : 'متوقف — لن تُرسل أي تحديات'} • المفاتيح تُضاف لرصيد «افتحها من اطلبها»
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
          {settings.is_enabled ? 'إيقاف الرادار' : 'تشغيل الرادار'}
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mt-4">
        {numField('تحديات شهريًا', 'monthly_limit')}
        {numField('منها بمفتاح', 'eligible_limit')}
        {numField('حد يومي', 'daily_limit')}
        {numField('النطاق (متر)', 'radius_meters')}
        {numField('بداية الدورة (يوم)', 'cycle_start_day')}
        {numField('صلاحية التحدي (ساعة)', 'challenge_ttl_hours')}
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
            ['أُرسل', stats.sent],
            ['أُجيب', stats.answered],
            ['صحيحة', stats.correct],
            ['خاطئة', stats.wrong],
            ['مفاتيح ممنوحة', stats.keys_granted],
            ['عملاء', stats.customers],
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
                {['العميل', 'اليوم', 'الكابتن معاه أوردر؟', 'بمفتاح؟', 'إجابة العميل', 'النتيجة', 'مفتاح'].map((h) => (
                  <th key={h} className="border border-slate-200 px-3 py-2 font-extrabold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {log.slice(0, 50).map((r: any, i: number) => (
                <tr key={r.id} className={i % 2 ? 'bg-slate-50' : 'bg-white'}>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{r.customer_name || r.customer_id}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{r.day_key}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.captain_has_order) ? 'معاه أوردر' : 'مش معاه'}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.is_key_eligible) ? 'نعم' : 'لا'}</td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                    {r.customer_answer === null || r.customer_answer === undefined
                      ? '—'
                      : Number(r.customer_answer)
                        ? 'معاه أوردر'
                        : 'مش معاه'}
                  </td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                    {r.status !== 'answered' ? r.status : Number(r.is_correct) ? 'صحيحة' : 'خاطئة'}
                  </td>
                  <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{Number(r.key_granted) ? '🔑' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
