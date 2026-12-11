import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import type { DispatchConfig, FinancialModelInput, Language, PricingRule, ServiceZone } from '../shared/types.ts';

interface Props {
  lang: Language;
  zones: ServiceZone[];
  onNotify: (msg: string) => void;
}

interface CommissionSettingsState {
  captain_delivery_commission_pct: number;
  default_merchant_commission_pct: number;
  parcels_commission_pct: number;
  rides_commission_pct: number;
  travel_commission_pct: number;
  cargo_commission_pct: number;
  home_services_commission_pct: number;
  market_commission_pct: number;
  updated_by?: string;
  updated_at?: string;
}

interface MerchantCommissionItem {
  id: string;
  business_name_ar: string;
  business_name_en: string;
  merchant_type: string;
  zone_name: string;
  commission_rate: number;
  verification_status: string;
  orders_count: number;
}

export const PricingDispatchSection: React.FC<Props> = ({ lang, zones, onNotify }) => {
  const isAr = lang === 'ar';
  const [subTab, setSubTab] = useState<'commissions' | 'pricing' | 'dispatch' | 'simulator' | 'financial'>('commissions');
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [selectedRule, setSelectedRule] = useState<PricingRule | null>(null);
  const [dispatchCfg, setDispatchCfg] = useState<DispatchConfig | null>(null);

  // Unified Commission System State
  const [commSettings, setCommSettings] = useState<CommissionSettingsState>({
    captain_delivery_commission_pct: 15,
    default_merchant_commission_pct: 5,
    parcels_commission_pct: 20,
    rides_commission_pct: 12,
    travel_commission_pct: 10,
    cargo_commission_pct: 15,
    home_services_commission_pct: 10,
    market_commission_pct: 5,
  });
  const [savingComm, setSavingComm] = useState(false);
  const [merchantCommList, setMerchantCommList] = useState<MerchantCommissionItem[]>([]);
  const [merchantRateDrafts, setMerchantRateDrafts] = useState<Record<string, string>>({});
  const [savingMerchantId, setSavingMerchantId] = useState<string | null>(null);
  const [merchantSearch, setMerchantSearch] = useState('');
  const [merchantTypeFilter, setMerchantTypeFilter] = useState('all');

  // Simulator state
  const [simInput, setSimInput] = useState({
    service_type: 'stores',
    vehicle_type: 'moto',
    zone_id: zones[0]?.id || 'zn_city_center',
    distance_km: 4.5,
    waiting_minutes: 0,
    is_express: false,
    basket_or_item_amount: 200,
    apply_peak_override: 1.0,
  });
  const [simResult, setSimResult] = useState<any>(null);
  const [dispatchResult, setDispatchResult] = useState<any>(null);

  // Financial Model state
  const [finInput, setFinInput] = useState<FinancialModelInput | null>(null);
  const [finOutput, setFinOutput] = useState<any>(null);

  const loadAll = async () => {
    const [c, r, d, fm] = await Promise.all([
      api.getCommissions(),
      api.getPricing(),
      api.getDispatchConfig(),
      api.getFinancialModel(),
    ]);
    if (c?.settings) {
      setCommSettings(c.settings);
    }
    if (Array.isArray(c?.merchants)) {
      setMerchantCommList(c.merchants);
      const drafts: Record<string, string> = {};
      for (const m of c.merchants) {
        drafts[m.id] = String(m.commission_rate);
      }
      setMerchantRateDrafts(drafts);
    }
    setRules(r);
    if (!selectedRule && r.length > 0) setSelectedRule(r[0]);
    setDispatchCfg(d);
    setFinInput(fm.input);
    setFinOutput(fm.output);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveCommissions = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingComm(true);
    try {
      await api.updateCommissions({
        captain_delivery_commission_pct: commSettings.captain_delivery_commission_pct,
        default_merchant_commission_pct: commSettings.default_merchant_commission_pct,
        parcels_commission_pct: commSettings.parcels_commission_pct,
        rides_commission_pct: commSettings.rides_commission_pct,
        travel_commission_pct: commSettings.travel_commission_pct,
        cargo_commission_pct: commSettings.cargo_commission_pct,
        home_services_commission_pct: commSettings.home_services_commission_pct,
        market_commission_pct: commSettings.market_commission_pct,
      });
      await loadAll();
      onNotify(isAr ? 'تم حفظ نظام العمولات وتطبيقه فورًا على جميع الخدمات' : 'Commission system saved & applied');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSavingComm(false);
    }
  };

  const handleSaveMerchantCommission = async (merchant: MerchantCommissionItem) => {
    const raw = Number(merchantRateDrafts[merchant.id] ?? merchant.commission_rate);
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
      onNotify(isAr ? 'أدخل نسبة عمولة صحيحة بين 0 و 100%' : 'Enter a valid percentage (0-100%)');
      return;
    }
    setSavingMerchantId(merchant.id);
    try {
      await api.updateMerchantCommission(merchant.id, raw);
      setMerchantCommList((prev) =>
        prev.map((m) => (m.id === merchant.id ? { ...m, commission_rate: Number(raw.toFixed(2)) } : m))
      );
      onNotify(
        isAr
          ? `تم حفظ عمولة ${merchant.business_name_ar}: ${raw}% على المنتجات المباعة فقط`
          : `Saved ${merchant.business_name_en || merchant.business_name_ar}: ${raw}%`
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSavingMerchantId(null);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRule) return;
    await api.updatePricing(selectedRule.id, { ...selectedRule, reason: 'تعديل تسعيرة التوصيل والمسافات من لوحة التحكم' });
    await loadAll();
    onNotify(isAr ? 'تم حفظ تسعيرة التوصيل بنجاح' : 'Delivery fare rule saved');
  };

  const handleSaveDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchCfg) return;
    try {
      await api.updateDispatchConfig(dispatchCfg as unknown as Record<string, unknown>);
      await loadAll();
      onNotify(isAr ? 'تم حفظ أوزان وإعدادات التوزيع بنجاح' : 'Dispatch config saved');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleRunSimulation = async () => {
    const priceRes = await api.simulatePrice(simInput);
    setSimResult(priceRes);
    if (simInput.service_type !== 'market') {
      const dispRes = await api.testDispatch({
        service_type: simInput.service_type,
        required_vehicle: simInput.service_type === 'rides' ? simInput.vehicle_type : undefined,
        pickup_lat: 31.1583,
        pickup_lng: 31.9369,
      });
      setDispatchResult(dispRes);
    } else {
      setDispatchResult(null);
    }
  };

  const handleSaveFinancialModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!finInput) return;
    const res = await api.updateFinancialModel(finInput as unknown as Record<string, unknown>);
    setFinInput(res.input);
    setFinOutput(res.output);
    onNotify(isAr ? 'تم تحديث وحفظ حسابات النموذج المالي للسيناريوهات الثلاثة' : 'Financial model recalculated & saved');
  };

  const filteredMerchants = merchantCommList.filter((m) => {
    if (merchantTypeFilter !== 'all' && m.merchant_type !== merchantTypeFilter) return false;
    const q = merchantSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.business_name_ar.toLowerCase().includes(q) ||
      m.business_name_en.toLowerCase().includes(q) ||
      m.zone_name.toLowerCase().includes(q)
    );
  });

  const merchantTypeLabel = (t: string) => {
    switch (t) {
      case 'restaurant':
        return 'مطعم';
      case 'pharmacy':
        return 'صيدلية';
      case 'supermarket':
      case 'grocery':
        return 'سوبر ماركت';
      default:
        return 'متجر';
    }
  };

  const sampleDeliveryFee = 20;
  const sampleCaptainComm = Number(((sampleDeliveryFee * commSettings.captain_delivery_commission_pct) / 100).toFixed(2));
  const sampleCaptainNet = Number((sampleDeliveryFee - sampleCaptainComm).toFixed(2));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { id: 'commissions', label: isAr ? 'نظام العمولات الرسمي' : 'Commission System' },
          { id: 'pricing', label: isAr ? 'تسعيرة التوصيل والمسافات' : 'Delivery & Fare Pricing' },
          { id: 'dispatch', label: isAr ? 'خوارزمية التوزيع وسقف الكاش' : 'Dispatch Weights & Cash Cap' },
          { id: 'simulator', label: isAr ? 'مختبر حساب الطلب والتوزيع' : 'Live Price & Dispatch Tester' },
          { id: 'financial', label: isAr ? 'النموذج المالي (3 سيناريوهات)' : '3-Scenario Financial Model' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === t.id ? 'bg-white text-slate-900 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'commissions' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveCommissions} className="space-y-5">
            {/* 1. Captain Delivery Commission (ONLY on delivery_fee) */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {isAr ? '1) عمولة الطيار (الدليفري) — على رسوم التوصيل فقط' : '1) Captain Commission — Delivery Fee Only'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {isAr
                      ? 'تُخصم من محفظة الطيار عند تسليم طلبات المطاعم والمتاجر والصيدليات كنسبة من رسوم التوصيل فقط (لا علاقة لها بسعر المنتجات نهائيًا).'
                      : 'Deducted from captain wallet on order delivery as % of delivery fee only (never product subtotal).'}
                  </p>
                </div>
                <span className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 tabular-nums">
                  {isAr
                    ? `صافي الطيار من التوصيل: ${Math.max(0, 100 - commSettings.captain_delivery_commission_pct).toFixed(1)}%`
                    : `Captain Keeps: ${Math.max(0, 100 - commSettings.captain_delivery_commission_pct).toFixed(1)}%`}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                <div className="md:col-span-4">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {isAr ? 'نسبة عمولة المنصة من رسوم التوصيل (%)' : 'Platform % of Delivery Fee'}
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={commSettings.captain_delivery_commission_pct}
                      onChange={(e) =>
                        setCommSettings({
                          ...commSettings,
                          captain_delivery_commission_pct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-base font-bold text-slate-900 tabular-nums"
                    />
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">%</span>
                  </div>
                </div>

                <div className="md:col-span-8 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {isAr ? `مثال توضيحي: لو رسوم التوصيل ${sampleDeliveryFee} ج.م` : `Example (${sampleDeliveryFee} EGP delivery):`}
                  </span>
                  <div className="flex items-center gap-4 tabular-nums font-bold">
                    <span className="text-red-700">
                      {isAr ? `يُخصم من الطيار: ${sampleCaptainComm} ج.م` : `Platform: ${sampleCaptainComm} EGP`}
                    </span>
                    <span className="text-emerald-700">
                      {isAr ? `صافي الطيار: ${sampleCaptainNet} ج.م` : `Captain Net: ${sampleCaptainNet} EGP`}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Parcels, Rides & All Other Services (Full Service Commission) */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">
                  {isAr ? '2) عمولة الطرود والمشاوير وباقي الخدمات — على كامل قيمة الخدمة' : '2) Parcels, Rides & Other Services — Full Service Value'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {isAr
                    ? 'حدد النسبة المئوية للمنصة على كامل قيمة كل خدمة (تُطبّق فورًا وتُحدّث جميع شاشات التطبيقات تلقائيًا).'
                    : 'Set platform commission percentage applied to the full value of each service.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[
                  {
                    key: 'parcels_commission_pct' as const,
                    title: isAr ? 'الطرود (اطلبها أي حاجة)' : 'Parcels',
                    hint: isAr ? 'على كامل رسوم توصيل الطرد' : 'On full parcel delivery fee',
                  },
                  {
                    key: 'rides_commission_pct' as const,
                    title: isAr ? 'المشاوير (توكتوك / موتوسيكل / ملاكي)' : 'Rides',
                    hint: isAr ? 'على كامل أجرة المشوار' : 'On full ride fare',
                  },
                  {
                    key: 'travel_commission_pct' as const,
                    title: isAr ? 'السفر بين المدن (حجز للسفر)' : 'Intercity Travel',
                    hint: isAr ? 'على كامل قيمة المقاعد المحجوزة' : 'On full booking amount',
                  },
                  {
                    key: 'cargo_commission_pct' as const,
                    title: isAr ? 'نقل الأثاث والبضائع (انقل أشيائك)' : 'Cargo Moving',
                    hint: isAr ? 'على كامل تكلفة خدمة النقل' : 'On full cargo move fee',
                  },
                  {
                    key: 'home_services_commission_pct' as const,
                    title: isAr ? 'الخدمات المنزلية (الصنايعية)' : 'Home Services',
                    hint: isAr ? 'على كامل قيمة الخدمة المنفذة' : 'On full service price',
                  },
                  {
                    key: 'market_commission_pct' as const,
                    title: isAr ? 'السوق المحلي (Market)' : 'Local Market',
                    hint: isAr ? 'على كامل سعر المنتج المباع' : 'On full sold listing price',
                  },
                ].map((svc) => (
                  <div key={svc.key} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-800">{svc.title}</label>
                      <p className="text-[11px] text-slate-500">{svc.hint}</p>
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        value={commSettings[svc.key]}
                        onChange={(e) =>
                          setCommSettings({
                            ...commSettings,
                            [svc.key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-bold text-slate-900 tabular-nums"
                      />
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">%</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <label className="text-xs font-bold text-slate-700 whitespace-nowrap">
                    {isAr ? 'النسبة الافتراضية لأي تاجر جديد (%):' : 'Default % for New Merchants:'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={commSettings.default_merchant_commission_pct}
                    onChange={(e) =>
                      setCommSettings({
                        ...commSettings,
                        default_merchant_commission_pct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-24 px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-bold text-slate-900 tabular-nums"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingComm}
                  className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-bold rounded-lg whitespace-nowrap"
                >
                  {savingComm
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                    ? 'حفظ نسب العمولات'
                    : 'Save Commission Rates'}
                </button>
              </div>
            </div>
          </form>

          {/* 3. Per-Merchant Custom Commissions (Products Subtotal ONLY, away from delivery) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {isAr
                    ? '3) عمولة التجار (المطاعم والمتاجر والصيدليات) — على المنتجات المباعة فقط'
                    : '3) Per-Merchant Commission — Sold Products Only'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {isAr
                    ? 'تُحسب على قيمة المنتجات المباعة فقط بعيدًا عن رسوم التوصيل، وتُقيد على حساب تسوية التاجر (لا تُخصم من الطيار) ومخصصة لكل تاجر.'
                    : 'Calculated strictly on sold products subtotal (excluding delivery), booked to merchant settlement, customized per merchant.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={merchantSearch}
                  onChange={(e) => setMerchantSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم المطعم أو المتجر...' : 'Search merchant...'}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs w-52"
                />
                <select
                  value={merchantTypeFilter}
                  onChange={(e) => setMerchantTypeFilter(e.target.value)}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="all">{isAr ? 'كل الأنشطة' : 'All Types'}</option>
                  <option value="restaurant">{isAr ? 'المطاعم' : 'Restaurants'}</option>
                  <option value="pharmacy">{isAr ? 'الصيدليات' : 'Pharmacies'}</option>
                  <option value="supermarket">{isAr ? 'السوبر ماركت' : 'Supermarkets'}</option>
                  <option value="store">{isAr ? 'المتاجر' : 'Stores'}</option>
                </select>
              </div>
            </div>

            {filteredMerchants.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                {isAr ? 'لا يوجد تجار مطابقون للبحث' : 'No matching merchants'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 text-start">{isAr ? 'التاجر / المطعم' : 'Merchant'}</th>
                      <th className="py-2.5 text-start">{isAr ? 'النشاط' : 'Type'}</th>
                      <th className="py-2.5 text-start">{isAr ? 'المنطقة' : 'Zone'}</th>
                      <th className="py-2.5 text-start">{isAr ? 'عمولة المنتجات (%)' : 'Products Comm (%)'}</th>
                      <th className="py-2.5 text-end">{isAr ? 'حفظ' : 'Save'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMerchants.map((m) => {
                      const draftVal = merchantRateDrafts[m.id] ?? String(m.commission_rate);
                      const isDirty = Number(draftVal) !== Number(m.commission_rate);
                      return (
                        <tr key={m.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 font-bold text-slate-900">{m.business_name_ar || m.business_name_en}</td>
                          <td className="py-2.5 text-xs text-slate-600">{merchantTypeLabel(m.merchant_type)}</td>
                          <td className="py-2.5 text-xs text-slate-600">{m.zone_name || '—'}</td>
                          <td className="py-2.5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                value={draftVal}
                                onChange={(e) =>
                                  setMerchantRateDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveMerchantCommission(m);
                                  }
                                }}
                                className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm font-bold text-slate-900 tabular-nums"
                              />
                              <span className="text-xs font-bold text-slate-500">%</span>
                            </div>
                          </td>
                          <td className="py-2.5 text-end">
                            <button
                              type="button"
                              disabled={savingMerchantId === m.id}
                              onClick={() => handleSaveMerchantCommission(m)}
                              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                isDirty
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                              }`}
                            >
                              {savingMerchantId === m.id ? '...' : isAr ? 'حفظ' : 'Save'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'pricing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">
              {isAr ? 'اختر تسعيرة التوصيل / المسافة' : 'Select Delivery / Fare Rule'}
            </h3>
            <div className="divide-y divide-slate-100">
              {rules.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setSelectedRule({ ...r })}
                  className={`w-full text-start py-3 px-3 rounded-lg transition-colors flex items-center justify-between gap-2 ${
                    selectedRule?.id === r.id ? 'bg-orange-50 text-orange-900' : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold">{isAr ? r.title_ar : r.title_en}</p>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {isAr
                        ? `أساسي: ${r.base_fee} ج.م · لكل كم: ${r.per_km_rate} ج.م · حد أدنى: ${r.min_fare} ج.م`
                        : `Base: ${r.base_fee} EGP · Km: ${r.per_km_rate} · Min: ${r.min_fare}`}
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">{r.vehicle_type}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
            {selectedRule ? (
              <form onSubmit={handleSaveRule} className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">{isAr ? selectedRule.title_ar : selectedRule.title_en}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isAr ? 'لتعديل نسب العمولات استخدم تبويب «نظام العمولات الرسمي».' : 'Use Commission System tab to adjust commissions.'}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedRule.is_active}
                      onChange={(e) => setSelectedRule({ ...selectedRule, is_active: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    {isAr ? 'قاعدة مفعّلة' : 'Active Rule'}
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {[
                    ['base_fee', isAr ? 'الرسوم الأساسية / الفتح (ج.م)' : 'Base Fee (EGP)'],
                    ['base_distance_km', isAr ? 'مسافة السماح الأساسية (كم)' : 'Base Distance (km)'],
                    ['per_km_rate', isAr ? 'سعر الكيلومتر الإضافي (ج.م)' : 'Per Km Rate (EGP)'],
                    ['min_fare', isAr ? 'الحد الأدنى للرسوم/الرحلة' : 'Minimum Fare (EGP)'],
                    ['express_fee', isAr ? 'رسوم الطلب العاجل Express' : 'Express Fee (EGP)'],
                    ['peak_multiplier', isAr ? 'معامل وقت الذروة (مثل 1.2)' : 'Peak Multiplier'],
                    ['per_min_waiting_rate', isAr ? 'رسوم دقيقة الانتظار' : 'Waiting / Min (EGP)'],
                    ['waiting_grace_min', isAr ? 'دقائق سماح الانتظار' : 'Waiting Grace (min)'],
                    ['cancellation_fee', isAr ? 'رسوم الإلغاء (ج.م)' : 'Cancellation Fee (EGP)'],
                  ].map(([field, label]) => (
                    <div key={field}>
                      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                      <input
                        type="number"
                        step="0.05"
                        value={Number((selectedRule as unknown as Record<string, unknown>)[field] ?? 0)}
                        onChange={(e) => setSelectedRule({ ...selectedRule, [field]: Number(e.target.value) })}
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-sm tabular-nums"
                      />
                    </div>
                  ))}
                </div>

                <div className="pt-3 border-t border-slate-200 flex justify-end">
                  <button
                    type="submit"
                    className="px-5 py-2 bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium rounded-lg whitespace-nowrap"
                  >
                    {isAr ? 'حفظ تسعيرة التوصيل' : 'Save Delivery Fare'}
                  </button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-slate-500">{isAr ? 'اختر قاعدة للتعديل' : 'Select a rule'}</p>
            )}
          </div>
        </div>
      )}

      {subTab === 'dispatch' && dispatchCfg && (
        <form onSubmit={handleSaveDispatch} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isAr ? 'إعدادات خوارزمية توزيع الطلبات وسقف الكاش' : 'Smart Dispatch Algorithm & Cash Cap'}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {isAr
                ? 'اضبط أوزان اختيار الكابتن (يجب أن يكون مجموع الأوزان الأربعة = 1.00)، ومهلة القبول بالثواني، ونطاق البحث بالكيلومتر، والسقف النقدي الافتراضي.'
                : 'Adjust captain scoring weights (sum must equal 1.00), response timeout, search radii, and default cash limit.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['weight_proximity', isAr ? 'وزن القرب الجغرافي (0..1)' : 'Proximity Weight'],
              ['weight_acceptance', isAr ? 'وزن نسبة القبول (0..1)' : 'Acceptance Weight'],
              ['weight_rating', isAr ? 'وزن تقييم العملاء (0..1)' : 'Rating Weight'],
              ['weight_idle_time', isAr ? 'وزن عدالة الانتظار (0..1)' : 'Idle Fairness Weight'],
              ['offer_timeout_sec', isAr ? 'مهلة رد الكابتن (ثانية)' : 'Offer Timeout (sec)'],
              ['initial_radius_km', isAr ? 'نطاق البحث المبدئي (كم)' : 'Initial Radius (km)'],
              ['expanded_radius_km', isAr ? 'نطاق التوسيع للقرى (كم)' : 'Expanded Radius (km)'],
              ['max_radius_km', isAr ? 'أقصى نطاق بحث (كم)' : 'Max Radius (km)'],
              ['max_rejections_before_alert', isAr ? 'تنبيه المشرف بعد رفض (مرة)' : 'Alert After Rejections'],
              ['default_cash_limit', isAr ? 'السقف النقدي للكابتن (ج.م)' : 'Default Cash Cap (EGP)'],
            ].map(([field, label]) => (
              <div key={field}>
                <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                <input
                  type="number"
                  step="0.05"
                  value={Number((dispatchCfg as unknown as Record<string, unknown>)[field] ?? 0)}
                  onChange={(e) => setDispatchCfg({ ...dispatchCfg, [field]: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm tabular-nums"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            <span className="text-xs text-slate-600 tabular-nums">
              {isAr ? 'مجموع الأوزان الحالي:' : 'Current Weights Sum:'}{' '}
              <strong className="text-slate-900">
                {(
                  Number(dispatchCfg.weight_proximity) +
                  Number(dispatchCfg.weight_acceptance) +
                  Number(dispatchCfg.weight_rating) +
                  Number(dispatchCfg.weight_idle_time)
                ).toFixed(2)}
              </strong>
            </span>
            <button
              type="submit"
              className="px-5 py-2 bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium rounded-lg whitespace-nowrap"
            >
              {isAr ? 'حفظ إعدادات التوزيع' : 'Save Dispatch Config'}
            </button>
          </div>
        </form>
      )}

      {subTab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              {isAr ? 'اختبار التسعير الفعلي وتوزيع الكابتن' : 'Simulate Price & Dispatch'}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">{isAr ? 'الخدمة' : 'Service'}</label>
                <select
                  value={simInput.service_type}
                  onChange={(e) => setSimInput({ ...simInput, service_type: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="stores">{isAr ? 'طلب متجر / مطعم' : 'Store / Restaurant'}</option>
                  <option value="pharmacy">{isAr ? 'اطلبها فارما (صيدلية)' : 'Pharmacy'}</option>
                  <option value="parcels">{isAr ? 'اطلبها أي حاجة (طرد)' : 'Parcel (Anything)'}</option>
                  <option value="rides">{isAr ? 'اطلبها مشوار (رحلة)' : 'Ride'}</option>
                  <option value="market">{isAr ? 'السوق (بيع بين الأفراد)' : 'Market C2C'}</option>
                </select>
              </div>
              {simInput.service_type === 'rides' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{isAr ? 'نوع المركبة' : 'Vehicle'}</label>
                  <select
                    value={simInput.vehicle_type}
                    onChange={(e) => setSimInput({ ...simInput, vehicle_type: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                  >
                    <option value="moto">Moto – موتوسيكل</option>
                    <option value="tuktuk">TukTuk – توكتوك مرخص</option>
                    <option value="car">Car – سيارة</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">{isAr ? 'المنطقة / القرية' : 'Zone'}</label>
                <select
                  value={simInput.zone_id}
                  onChange={(e) => setSimInput({ ...simInput, zone_id: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  {zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name_ar} (+{z.remote_area_fee} ج.م)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{isAr ? 'المسافة (كم)' : 'Distance (km)'}</label>
                  <input
                    type="number"
                    step="0.5"
                    value={simInput.distance_km}
                    onChange={(e) => setSimInput({ ...simInput, distance_km: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {isAr ? 'قيمة الطلب / السلعة (ج.م)' : 'Basket / Item Value'}
                  </label>
                  <input
                    type="number"
                    value={simInput.basket_or_item_amount}
                    onChange={(e) => setSimInput({ ...simInput, basket_or_item_amount: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm tabular-nums"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simInput.is_express}
                  onChange={(e) => setSimInput({ ...simInput, is_express: e.target.checked })}
                />
                {isAr ? 'طلب عاجل (Express)' : 'Express Delivery'}
              </label>
              <button
                type="button"
                onClick={handleRunSimulation}
                className="w-full py-2.5 bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium rounded-lg"
              >
                {isAr ? 'احسب التكلفة واختبر التوزيع الآن' : 'Calculate & Test Dispatch'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-4">
            {simResult ? (
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <h4 className="text-sm font-bold text-slate-900">
                  {isAr ? 'نتيجة التسعير التفصيلية' : 'Pricing Breakdown'} — {simResult.rule_used}
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-xs text-slate-500">{isAr ? 'يدفع العميل' : 'Customer Pays'}</p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{simResult.customer_total} ج.م</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-xs text-slate-500">{isAr ? 'رسوم التوصيل/الرحلة' : 'Delivery / Fare'}</p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{simResult.delivery_or_fare_fee} ج.م</p>
                  </div>
                  <div className="p-3 bg-teal-50 rounded-lg border border-teal-200">
                    <p className="text-xs text-teal-700">{isAr ? 'صافي ربح المنصة' : 'Platform Revenue'}</p>
                    <p className="text-lg font-bold text-teal-800 tabular-nums mt-1">{simResult.platform_commission} ج.م</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-xs text-slate-500">{isAr ? 'صافي الكابتن' : 'Captain Payout'}</p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{simResult.captain_payout} ج.م</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-lg p-6 text-sm text-slate-500">
                {isAr
                  ? 'اضغط على «احسب التكلفة واختبر التوزيع الآن» لمشاهدة توزيع الجنيهات على العميل والتاجر والكابتن والمنصة حسب قواعدك الحالية.'
                  : 'Run a simulation to inspect exact pricing & dispatch ranking.'}
              </div>
            )}

            {dispatchResult && (
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  {isAr ? 'نتيجة خوارزمية التوزيع الذكي (من الكباتن الفعليين)' : 'Live Smart Dispatch Ranking'}
                </h4>
                {dispatchResult.winner ? (
                  <p className="text-xs text-teal-700 font-medium">
                    {isAr
                      ? `المرشح الأول لاستقبال الطلب: ${dispatchResult.winner.full_name} (${dispatchResult.winner.vehicle_type} · ${dispatchResult.winner.plate_number}) — درجة الأولوية: ${dispatchResult.winner.score}/100`
                      : `Top Dispatch Candidate: ${dispatchResult.winner.full_name} — Score: ${dispatchResult.winner.score}/100`}
                  </p>
                ) : (
                  <p className="text-xs text-amber-700 font-medium">
                    {isAr ? 'لا يوجد كابتن متاح ومؤهل لهذه الخدمة حاليًا.' : 'No eligible captain available right now.'}
                  </p>
                )}
                {dispatchResult.candidates.length > 0 && (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 text-start">{isAr ? 'الكابتن' : 'Captain'}</th>
                        <th className="py-2 text-start">{isAr ? 'المسافة' : 'Dist'}</th>
                        <th className="py-2 text-start">{isAr ? 'القبول' : 'Accept'}</th>
                        <th className="py-2 text-start">{isAr ? 'الكاش بيده' : 'Cash'}</th>
                        <th className="py-2 text-end">{isAr ? 'الدرجة' : 'Score'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dispatchResult.candidates.map((c: any) => (
                        <tr key={c.captain_id}>
                          <td className="py-2 font-medium text-slate-800">{c.full_name}</td>
                          <td className="py-2 tabular-nums">{c.distance_km} كم</td>
                          <td className="py-2 tabular-nums">{c.acceptance_rate}%</td>
                          <td className="py-2 tabular-nums">
                            {c.cash_on_hand}/{c.cash_limit}
                          </td>
                          <td className="py-2 text-end font-bold text-orange-600 tabular-nums">{c.score}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {dispatchResult.excluded.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 space-y-1">
                    <p className="font-medium text-slate-700">{isAr ? 'كباتن مستبعدون تلقائيًا:' : 'Auto-excluded captains:'}</p>
                    {dispatchResult.excluded.map((ex: any, i: number) => (
                      <p key={i}>
                        {ex.captain_name} · {ex.reason}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'financial' && finInput && finOutput && (
        <div className="space-y-6">
          <form onSubmit={handleSaveFinancialModel} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {isAr ? 'مُخطّط النموذج المالي (تعديل افتراضات المنزلة وحساب التعادل)' : 'Interactive 3-Scenario Financial Model'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr ? 'عدل حجم العمليات والعمولات والتكاليف الثابتة لمعاينة الأثر المالي الفوري.' : 'Adjust order volume, rates, and fixed costs.'}
                </p>
              </div>
              <button
                type="submit"
                className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                {isAr ? 'إعادة الحساب والحفظ' : 'Recalculate & Save'}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {[
                ['monthly_orders_conservative', isAr ? 'عمليات/شهر (متحفظ)' : 'Conservative Orders'],
                ['monthly_orders_moderate', isAr ? 'عمليات/شهر (متوسط)' : 'Moderate Orders'],
                ['monthly_orders_optimistic', isAr ? 'عمليات/شهر (متفائل)' : 'Optimistic Orders'],
                ['store_commission_pct', isAr ? 'عمولة المتاجر (%)' : 'Store Comm %'],
                ['parcel_commission_pct', isAr ? 'عمولة الطرود (%)' : 'Parcel Comm %'],
                ['ride_commission_pct', isAr ? 'عمولة المشاوير (%)' : 'Ride Comm %'],
                ['travel_commission_pct', isAr ? 'عمولة حجز السفر (%)' : 'Travel Comm %'],
                ['market_commission_pct', isAr ? 'عمولة السوق (%)' : 'Market Comm %'],
                ['variable_cost_per_tx', isAr ? 'تكلفة متغيرة/عملية' : 'Variable Cost/Tx'],
                ['fixed_cost_conservative', isAr ? 'تكلفة ثابتة (متحفظ)' : 'Fixed Cost (Cons.)'],
                ['fixed_cost_moderate', isAr ? 'تكلفة ثابتة (متوسط)' : 'Fixed Cost (Mod.)'],
                ['fixed_cost_optimistic', isAr ? 'تكلفة ثابتة (متفائل)' : 'Fixed Cost (Opt.)'],
                ['avg_store_basket', isAr ? 'متوسط سلة المتجر' : 'Avg Basket (EGP)'],
              ].map(([k, label]) => (
                <div key={k}>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">{label}</label>
                  <input
                    type="number"
                    value={Number((finInput as unknown as Record<string, unknown>)[k] ?? 0)}
                    onChange={(e) => setFinInput({ ...finInput, [k]: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded text-xs tabular-nums"
                  />
                </div>
              ))}
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
            <div className="flex flex-wrap items-center gap-6 text-xs text-slate-600 mb-4 pb-3 border-b border-slate-100 tabular-nums">
              <span>
                {isAr ? 'متوسط GMV للعملية:' : 'Blended GMV/Tx:'} <strong className="text-slate-900">{finOutput.unit_economics.blended_gmv} ج.م</strong>
              </span>
              <span>
                {isAr ? 'إيراد المنصة/عملية:' : 'Revenue/Tx:'}{' '}
                <strong className="text-slate-900">{finOutput.unit_economics.blended_platform_revenue} ج.م</strong>
              </span>
              <span>
                {isAr ? 'هامش المساهمة/عملية:' : 'Contribution Margin/Tx:'}{' '}
                <strong className="text-teal-700">{finOutput.unit_economics.contribution_margin_per_tx} ج.م</strong>
              </span>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 text-start">{isAr ? 'البند المالي الشهري' : 'Monthly Metric'}</th>
                  <th className="py-2.5 text-end">{isAr ? 'المتحفظ' : 'Conservative'}</th>
                  <th className="py-2.5 text-end">{isAr ? 'المتوسط' : 'Moderate'}</th>
                  <th className="py-2.5 text-end">{isAr ? 'المتفائل' : 'Optimistic'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {[
                  ['orders', isAr ? 'عدد العمليات الشهرية' : 'Monthly Transactions'],
                  ['gmv', isAr ? 'إجمالي المبيعات (GMV)' : 'Total GMV (EGP)'],
                  ['merchant_payables', isAr ? 'مستحقات التجار والبائعين' : 'Merchant Payables'],
                  ['captain_payables', isAr ? 'مستحقات الكباتن' : 'Captain Payables'],
                  ['platform_revenue', isAr ? 'إيرادات المنصة الإجمالية' : 'Platform Revenue'],
                  ['variable_costs', isAr ? 'التكاليف المتغيرة' : 'Variable Costs'],
                  ['contribution_margin', isAr ? 'إجمالي هامش المساهمة' : 'Contribution Margin'],
                  ['fixed_costs', isAr ? 'التكاليف الثابتة' : 'Fixed Costs'],
                  ['break_even_orders', isAr ? 'نقطة التعادل (عدد العمليات)' : 'Break-Even Orders'],
                  ['net_profit', isAr ? 'صافي الربح التشغيلي (ج.م)' : 'Net Operating Profit'],
                ].map(([field, label]) => (
                  <tr key={field} className={field === 'net_profit' ? 'font-bold bg-slate-50' : ''}>
                    <td className="py-2.5 text-slate-800">{label}</td>
                    {finOutput.scenarios.map((sc: any) => (
                      <td
                        key={sc.scenario}
                        className={`py-2.5 text-end ${
                          field === 'net_profit' ? (sc[field] >= 0 ? 'text-teal-700' : 'text-red-600') : 'text-slate-900'
                        }`}
                      >
                        {Number(sc[field]).toLocaleString('en-US')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
