import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { CouponRecord, Language } from '../shared/types.ts';
import { MarketAdminPanel } from './market/MarketAdminPanel.tsx';
import { CaptainWalletsAdminPanel } from './CaptainWalletsAdminPanel.tsx';
import { DailyShiftSection } from './DailyShiftSection.tsx';

interface Props {
  lang: Language;
  mode: 'market' | 'finance';
  isSuperAdmin?: boolean;
  onNotify: (msg: string) => void;
  onRefreshOverview: () => Promise<void>;
}

export const MarketFinanceSection: React.FC<Props> = ({ lang, mode, isSuperAdmin = false, onNotify, onRefreshOverview }) => {
  const isAr = lang === 'ar';
  const [financeData, setFinanceData] = useState<any>(null);
  const [financeSubTab, setFinanceSubTab] = useState<'captain_wallets' | 'ledger' | 'daily_shift'>('captain_wallets');
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);

  const [adjustForm, setAdjustForm] = useState({
    wallet_id: '',
    direction: 'credit',
    amount: 50,
    reason: '',
  });

  const [couponForm, setCouponForm] = useState({
    code: '',
    discount_type: 'fixed',
    discount_value: 15,
    max_discount: 25,
    min_order_amount: 100,
    funded_by: 'platform',
  });

  const loadData = async () => {
    if (mode === 'market') return; // إدارة السوق بتحمّل بياناتها بنفسها
    const [f, c] = await Promise.all([api.getFinance(), api.getCoupons()]);
    setFinanceData(f);
    setCoupons(c);
    if (!adjustForm.wallet_id && f.wallets.length > 0) {
      setAdjustForm((prev) => ({ ...prev, wallet_id: f.wallets[0].id }));
    }
  };

  useEffect(() => {
    loadData();
  }, [mode]);

  const handleAdjustWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.adjustWallet({
        ...adjustForm,
        idempotency_key: `ui_adj_${adjustForm.wallet_id}_${Date.now()}`,
      });
      setAdjustForm({ ...adjustForm, reason: '' });
      await Promise.all([loadData(), onRefreshOverview()]);
      onNotify(isAr ? 'تم تنفيذ التسوية المالية وتسجيل القيد المزدوج وسبب التعديل' : 'Ledger adjustment posted');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleSettlement = async (id: string, status: string) => {
    await api.updateSettlement(id, { status });
    await Promise.all([loadData(), onRefreshOverview()]);
    onNotify(isAr ? 'تم تحديث حالة التسوية المالية' : 'Settlement updated');
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!couponForm.code.trim()) return;
    await api.createCoupon({ ...couponForm, applicable_services: ['stores', 'parcels', 'pharmacy'] });
    setCouponForm({ ...couponForm, code: '' });
    await loadData();
    onNotify(isAr ? 'تم إنشاء الكوبون التسويقي بنجاح' : 'Coupon created');
  };

  const handleDeleteCoupon = async (coupon: CouponRecord) => {
    const confirmed = window.confirm(
      isAr
        ? `متأكد إنك عايز تمسح الكوبون «${coupon.code}» نهائيًا؟ مش هينفع ترجّعه بعد المسح.`
        : `Permanently delete coupon "${coupon.code}"? This cannot be undone.`
    );
    if (!confirmed) return;
    try {
      await api.deleteCoupon(coupon.id);
      await loadData();
      onNotify(isAr ? `تم مسح الكوبون «${coupon.code}» نهائيًا` : `Coupon "${coupon.code}" deleted`);
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  if (mode === 'market') {
    return <MarketAdminPanel onNotify={onNotify} onRefreshOverview={onRefreshOverview} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-1.5 w-fit">
        <button
          type="button"
          onClick={() => setFinanceSubTab('captain_wallets')}
          className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
            financeSubTab === 'captain_wallets'
              ? 'bg-orange-600 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {isAr ? 'محافظ الطيارين وشات الشحن (فودافون كاش / إنستاباي)' : 'Captain Wallets & Top-Up Chat'}
        </button>
        <button
          type="button"
          onClick={() => setFinanceSubTab('ledger')}
          className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
            financeSubTab === 'ledger'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {isAr ? 'الدفتر المالي والتسويات والكوبونات' : 'Ledger, Settlements & Coupons'}
        </button>
        <button
          type="button"
          onClick={() => setFinanceSubTab('daily_shift')}
          className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
            financeSubTab === 'daily_shift'
              ? 'bg-teal-700 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {isAr ? 'الوردية اليومية' : 'Daily Shift'}
        </button>
      </div>

      {financeSubTab === 'daily_shift' && (
        <DailyShiftSection
          isAr={isAr}
          isSuperAdmin={isSuperAdmin}
          onNotify={onNotify}
          onRefreshOverview={onRefreshOverview}
        />
      )}

      {financeSubTab === 'captain_wallets' && (
        <CaptainWalletsAdminPanel
          lang={lang}
          onNotify={onNotify}
          onRefreshOverview={onRefreshOverview}
        />
      )}

      {financeSubTab === 'ledger' && financeData && (
        <>
          <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'المصالحة المحاسبية للدفتر المركزي (Double-Entry Ledger)' : 'Central Ledger Reconciliation'}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {isAr
                  ? 'كل معاملة مالية تُسجل بقيد مزدوج (مدين ودائن) غير قابل للتعديل مع مفتاح منع التكرار Idempotency.'
                  : 'Immutable double-entry ledger ensuring Debits always equal Credits.'}
              </p>
            </div>
            <div className="flex items-center gap-6 text-xs tabular-nums">
              <span>
                {isAr ? 'إجمالي المدين:' : 'Total Debit:'} <strong>{financeData.reconciliation.total_debit} ج.م</strong>
              </span>
              <span>
                {isAr ? 'إجمالي الدائن:' : 'Total Credit:'} <strong>{financeData.reconciliation.total_credit} ج.م</strong>
              </span>
              <span className={financeData.reconciliation.is_balanced ? 'text-teal-700 font-bold' : 'text-red-600 font-bold'}>
                {financeData.reconciliation.is_balanced ? (isAr ? 'الدفتر متوازن 100% ✓' : 'Balanced ✓') : 'Mismatch'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? 'المحافظ والأرصدة + التعديل الرقابي بالسبب' : 'Wallets & Controlled Manual Adjustment'}
              </h4>
              <div className="divide-y divide-slate-100">
                {financeData.wallets.map((w: any) => (
                  <div key={w.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">{w.owner_name}</span>
                      <span className="text-slate-500 ms-2">({w.owner_type})</span>
                    </div>
                    <div className="tabular-nums text-end">
                      <span className="font-bold text-slate-900">{w.available_balance} ج.م</span>
                      {w.pending_balance > 0 && <span className="text-amber-700 ms-2">(معلق: {w.pending_balance})</span>}
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleAdjustWallet} className="pt-3 border-t border-slate-200 space-y-3">
                <p className="text-xs font-semibold text-slate-700">
                  {isAr ? 'تسوية يدوية مقيدة بالسبب (تُسجل في Audit Log والدفتر):' : 'Audited Manual Wallet Adjustment:'}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={adjustForm.wallet_id}
                    onChange={(e) => setAdjustForm({ ...adjustForm, wallet_id: e.target.value })}
                    className="col-span-2 px-2.5 py-1.5 border border-slate-200 rounded text-xs bg-white"
                  >
                    {financeData.wallets.map((w: any) => (
                      <option key={w.id} value={w.id}>
                        {w.owner_name} ({w.available_balance} ج.م)
                      </option>
                    ))}
                  </select>
                  <select
                    value={adjustForm.direction}
                    onChange={(e) => setAdjustForm({ ...adjustForm, direction: e.target.value })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded text-xs bg-white"
                  >
                    <option value="credit">{isAr ? 'إضافة (+)' : 'Credit (+)'}</option>
                    <option value="debit">{isAr ? 'خصم (-)' : 'Debit (-)'}</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    value={adjustForm.amount}
                    onChange={(e) => setAdjustForm({ ...adjustForm, amount: Number(e.target.value) })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded text-xs tabular-nums"
                  />
                  <input
                    type="text"
                    placeholder={isAr ? 'السبب الإجباري للتسوية...' : 'Mandatory audit reason...'}
                    value={adjustForm.reason}
                    onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                    className="col-span-2 px-2.5 py-1.5 border border-slate-200 rounded text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg"
                >
                  {isAr ? 'تنفيذ القيد المالي' : 'Execute Ledger Entry'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h4 className="text-sm font-bold text-slate-900">
                {isAr ? 'تسويات ومستحقات الكباتن والتجار' : 'Captain & Merchant Settlements'}
              </h4>
              <div className="divide-y divide-slate-100">
                {financeData.settlements.map((s: any) => (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{s.beneficiary_name}</p>
                      <p className="text-slate-500 mt-0.5 tabular-nums">
                        {isAr ? 'صافي المستحق:' : 'Net:'} <strong>{s.net_payout} ج.م</strong> · {s.payout_method} · {s.status}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {s.status === 'requested' && (
                        <button
                          onClick={() => handleSettlement(s.id, 'approved')}
                          className="px-2.5 py-1 bg-slate-900 text-white rounded"
                        >
                          {isAr ? 'اعتماد' : 'Approve'}
                        </button>
                      )}
                      {(s.status === 'requested' || s.status === 'approved') && (
                        <button
                          onClick={() => handleSettlement(s.id, 'paid')}
                          className="px-2.5 py-1 bg-teal-600 text-white rounded"
                        >
                          {isAr ? 'تأكيد التحويل' : 'Mark Paid'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-3">
                <h4 className="text-xs font-bold text-slate-800">{isAr ? 'إدارة الكوبونات والعروض' : 'Promotional Coupons'}</h4>
                <form onSubmit={handleCreateCoupon} className="grid grid-cols-4 gap-2">
                  <input
                    type="text"
                    placeholder={isAr ? 'كود (مثال: OTLOB15)' : 'Code'}
                    value={couponForm.code}
                    onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded text-xs uppercase"
                  />
                  <input
                    type="number"
                    placeholder={isAr ? 'قيمة الخصم' : 'Value'}
                    value={couponForm.discount_value}
                    onChange={(e) => setCouponForm({ ...couponForm, discount_value: Number(e.target.value) })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded text-xs tabular-nums"
                  />
                  <select
                    value={couponForm.funded_by}
                    onChange={(e) => setCouponForm({ ...couponForm, funded_by: e.target.value })}
                    className="px-2 py-1.5 border border-slate-200 rounded text-xs bg-white"
                  >
                    <option value="platform">{isAr ? 'تتحمله المنصة' : 'Platform'}</option>
                    <option value="merchant">{isAr ? 'يتحمله التاجر' : 'Merchant'}</option>
                  </select>
                  <button type="submit" className="px-3 py-1.5 bg-orange-600 text-white text-xs rounded">
                    {isAr ? 'إضافة كوبون' : 'Create'}
                  </button>
                </form>
                <div className="divide-y divide-slate-100 text-xs">
                  {coupons.map((c) => (
                    <div key={c.id} className="py-2 flex items-center justify-between">
                      <span className="font-mono-num font-bold text-slate-900">
                        {c.code} · {c.discount_value} ج.م ({c.funded_by})
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          onClick={async () => {
                            await api.toggleCoupon(c.id, !c.is_active);
                            await loadData();
                          }}
                          className="text-slate-600 underline"
                        >
                          {c.is_active ? (isAr ? 'تعطيل' : 'Disable') : isAr ? 'تفعيل' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCoupon(c)}
                          className="inline-flex items-center gap-1 font-bold text-red-700 underline"
                          aria-label={isAr ? `مسح الكوبون ${c.code}` : `Delete coupon ${c.code}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {isAr ? 'مسح' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
            <h4 className="text-sm font-bold text-slate-900 mb-3">
              {isAr ? 'سجل القيود المحاسبية المركزية (Ledger Entries)' : 'Immutable Double-Entry Ledger Entries'}
            </h4>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-start">{isAr ? 'الحساب' : 'Account'}</th>
                  <th className="py-2 text-start">{isAr ? 'الوصف' : 'Description'}</th>
                  <th className="py-2 text-end">{isAr ? 'مدين (Debit)' : 'Debit'}</th>
                  <th className="py-2 text-end">{isAr ? 'دائن (Credit)' : 'Credit'}</th>
                  <th className="py-2 text-end">{isAr ? 'مفتاح عدم التكرار' : 'Idempotency'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {financeData.entries.map((e: any) => (
                  <tr key={e.id}>
                    <td className="py-2 font-mono-num text-slate-800">{e.account_code}</td>
                    <td className="py-2 text-slate-700">{e.description_ar}</td>
                    <td className="py-2 text-end font-medium text-slate-900">{e.debit > 0 ? e.debit : '—'}</td>
                    <td className="py-2 text-end font-medium text-teal-700">{e.credit > 0 ? e.credit : '—'}</td>
                    <td className="py-2 text-end font-mono-num text-slate-400">{e.idempotency_key}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
