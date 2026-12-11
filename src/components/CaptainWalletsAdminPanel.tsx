import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  Search,
  Send,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { Language } from '../shared/types.ts';

interface Props {
  lang: Language;
  onNotify: (msg: string) => void;
  onRefreshOverview: () => Promise<void>;
}

export const CaptainWalletsAdminPanel: React.FC<Props> = ({ lang, onNotify, onRefreshOverview }) => {
  const isAr = lang === 'ar';
  const [loading, setLoading] = useState(true);
  const [captains, setCaptains] = useState<Array<Record<string, any>>>([]);
  const [summary, setSummary] = useState({
    total_captains: 0,
    zero_balance_count: 0,
    pending_topups_total: 0,
    total_wallet_balance: 0,
  });
  const [paymentSettings, setPaymentSettings] = useState<Record<string, any>>({});
  const [search, setSearch] = useState('');
  const [selectedCaptainId, setSelectedCaptainId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Manual credit form
  const [creditAmount, setCreditAmount] = useState('');
  const [creditDirection, setCreditDirection] = useState<'credit' | 'debit'>('credit');
  const [creditMethod, setCreditMethod] = useState<'vodafone_cash' | 'instapay' | 'admin'>('vodafone_cash');
  const [creditNote, setCreditNote] = useState('');
  const [submittingCredit, setSubmittingCredit] = useState(false);

  // Chat reply
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  // Image lightbox
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [confirmResetCash, setConfirmResetCash] = useState(false);
  const [resettingCash, setResettingCash] = useState(false);

  const handleResetCashDue = async () => {
    if (!selectedCaptainId) return;
    setResettingCash(true);
    try {
      const res = await api.resetCaptainCashDue(selectedCaptainId);
      setConfirmResetCash(false);
      await Promise.all([loadList(true), loadDetail(selectedCaptainId), onRefreshOverview()]);
      onNotify(
        isAr
          ? `تم تصفير الكاش المستحق للمنصة (${Number(res.previous_amount || 0).toFixed(2)} ج.م ← 0.00 ج.م)`
          : `Cash due reset (${Number(res.previous_amount || 0).toFixed(2)} -> 0.00 EGP)`
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setResettingCash(false);
    }
  };

  const loadList = async (keepSelection = true) => {
    setLoading(true);
    try {
      const res = await api.getAdminCaptainWallets();
      setCaptains(res.captains || []);
      setSummary(
        res.summary || {
          total_captains: 0,
          zero_balance_count: 0,
          pending_topups_total: 0,
          total_wallet_balance: 0,
        }
      );
      setPaymentSettings(res.payment_settings || {});
      if (!keepSelection || !selectedCaptainId) {
        if ((res.captains || []).length > 0) {
          setSelectedCaptainId(String(res.captains[0].captain_id));
        }
      }
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (capId: string) => {
    setDetailLoading(true);
    try {
      const res = await api.getAdminCaptainWalletDetail(capId);
      setDetail(res);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    loadList(false);
  }, []);

  useEffect(() => {
    if (selectedCaptainId) {
      loadDetail(selectedCaptainId);
    }
  }, [selectedCaptainId]);

  const handleManualCredit = async (
    e?: React.FormEvent,
    override?: { amount: number; method?: 'vodafone_cash' | 'instapay' | 'admin'; chatMessageId?: string; note?: string }
  ) => {
    if (e) e.preventDefault();
    if (!selectedCaptainId) return;
    const amt = override ? override.amount : Number(creditAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify(isAr ? 'يرجى إدخال مبلغ شحن صحيح أكبر من صفر' : 'Enter a valid amount');
      return;
    }
    setSubmittingCredit(true);
    try {
      const res = await api.creditAdminCaptainWallet(selectedCaptainId, {
        amount: amt,
        direction: override ? 'credit' : creditDirection,
        payment_method: override?.method || creditMethod,
        note_ar: override?.note || creditNote.trim() || undefined,
        chat_message_id: override?.chatMessageId || null,
      });
      if (!override) {
        setCreditAmount('');
        setCreditNote('');
      }
      await Promise.all([loadList(true), loadDetail(selectedCaptainId), onRefreshOverview()]);
      onNotify(
        isAr
          ? `تم تحديث محفظة الطيار بنجاح — الرصيد الجديد: ${res.balanceAfter} ج.م`
          : `Captain wallet updated: ${res.balanceAfter} EGP`
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSubmittingCredit(false);
    }
  };

  const handleRejectTopup = async (msgId: string) => {
    if (!selectedCaptainId) return;
    const reason = window.prompt(
      isAr ? 'سبب رفض إيصال التحويل (سيظهر للطيار في الشات):' : 'Rejection reason:',
      'تعذر مطابقة إيصال التحويل، يرجى التأكد من الرقم والمبلغ وإعادة الإرسال'
    );
    if (!reason) return;
    try {
      await api.rejectAdminCaptainWalletTopup(selectedCaptainId, msgId, reason);
      await Promise.all([loadList(true), loadDetail(selectedCaptainId)]);
      onNotify(isAr ? 'تم تسجيل رفض طلب الشحن وإبلاغ الطيار' : 'Top-up claim rejected');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCaptainId || !replyText.trim()) return;
    setSendingReply(true);
    try {
      await api.sendAdminCaptainWalletChat(selectedCaptainId, replyText.trim());
      setReplyText('');
      await Promise.all([loadList(true), loadDetail(selectedCaptainId)]);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSendingReply(false);
    }
  };

  const filteredCaptains = captains.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      String(c.full_name || '').toLowerCase().includes(q) ||
      String(c.phone || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      {/* KPI Summary Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">{isAr ? 'إجمالي الطيارين' : 'Total Captains'}</p>
          <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">{summary.total_captains}</p>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-4">
          <p className="text-xs text-rose-700 font-semibold">
            {isAr ? 'متوقفون (رصيد 0 ج.م)' : 'Stopped at 0 EGP'}
          </p>
          <p className="text-xl font-extrabold text-rose-700 mt-1 tabular-nums">{summary.zero_balance_count}</p>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <p className="text-xs text-amber-800 font-semibold">
            {isAr ? 'طلبات شحن بانتظار الاعتماد' : 'Pending Top-Ups'}
          </p>
          <p className="text-xl font-extrabold text-amber-700 mt-1 tabular-nums">{summary.pending_topups_total}</p>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-4">
          <p className="text-xs text-emerald-700 font-semibold">
            {isAr ? 'إجمالي أرصدة محافظ الطيارين' : 'Total Captain Balances'}
          </p>
          <p className="text-xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {summary.total_wallet_balance} ج.م
          </p>
        </div>
      </div>

      {/* Platform Collection Numbers Info */}
      <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-bold text-amber-300 flex items-center gap-1.5">
            <Wallet className="w-4 h-4" />
            {isAr ? 'حسابات شحن محفظة الطيارين:' : 'Captain Top-Up Accounts:'}
          </span>
          <span>
            {isAr ? 'فودافون كاش:' : 'Vodafone Cash:'}{' '}
            <strong className="font-mono text-white">
              {paymentSettings.vodafone_cash_number || (isAr ? 'غير محدد (اضبطه من إعدادات الدفع)' : 'Not set')}
            </strong>
          </span>
          {paymentSettings.instapay_link && (
            <span>
              {isAr ? 'إنستاباي:' : 'InstaPay:'}{' '}
              <strong className="font-mono text-teal-300">{paymentSettings.instapay_link}</strong>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            loadList(true);
            if (selectedCaptainId) loadDetail(selectedCaptainId);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-lg font-semibold cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{isAr ? 'تحديث' : 'Refresh'}</span>
        </button>
      </div>

      {/* Main Split-Pane: Captain List + Selected Captain Chat & Credit Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Captains Sidebar */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[680px]">
          <div className="p-3 border-b border-slate-200">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute top-2.5 start-3" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'ابحث باسم الطيار أو رقم الهاتف...' : 'Search captain...'}
                className="w-full ps-9 pe-3 py-2 border border-slate-200 rounded-lg text-xs"
              />
            </div>
          </div>
          <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
            {loading && captains.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">جاري تحميل محافظ الطيارين...</div>
            ) : filteredCaptains.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">لا يوجد طيارون مطابقون للبحث</div>
            ) : (
              filteredCaptains.map((c) => {
                const selected = c.captain_id === selectedCaptainId;
                const isZero = Boolean(c.is_blocked_zero_balance);
                return (
                  <button
                    key={c.captain_id}
                    type="button"
                    onClick={() => setSelectedCaptainId(String(c.captain_id))}
                    className={`w-full text-start p-3.5 transition-colors cursor-pointer ${
                      selected ? 'bg-orange-50/80 border-s-4 border-orange-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900 truncate">{c.full_name}</p>
                        <p className="text-[11px] text-slate-500 font-mono">{c.phone}</p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[11px] font-extrabold tabular-nums shrink-0 ${
                          isZero
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {c.balance} ج.م
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      {isZero && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                          <AlertTriangle className="w-3 h-3" />
                          متوقف (رصيد 0)
                        </span>
                      )}
                      {c.pending_topups_count > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold">
                          {c.pending_topups_count} إيصال شحن جديد
                        </span>
                      )}
                      {c.unread_from_captain_count > 0 && (
                        <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">
                          {c.unread_from_captain_count} رسالة غير مقروءة
                        </span>
                      )}
                    </div>
                    {c.last_message && (
                      <p className="text-[11px] text-slate-500 mt-1.5 truncate">{c.last_message}</p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Captain Detail: Credit Controls + Top-Up Chat + Transactions */}
        <div className="lg:col-span-8 space-y-4">
          {!selectedCaptainId || !detail ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              {detailLoading
                ? 'جاري تحميل بيانات محفظة الطيار...'
                : 'اختر طياراً من القائمة لعرض شات الشحن والتحكم في رصيد محفظته'}
            </div>
          ) : (
            <>
              {/* Header + Manual Credit Form */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-base font-extrabold text-slate-900">
                      {detail.captain.full_name}
                    </h4>
                    <p className="text-xs text-slate-500">
                      {detail.captain.phone} · {detail.captain.vehicle_type} ({detail.captain.plate_number}) ·{' '}
                      <span
                        className={
                          detail.is_blocked_zero_balance
                            ? 'text-rose-700 font-bold'
                            : 'text-emerald-700 font-bold'
                        }
                      >
                        {detail.is_blocked_zero_balance
                          ? 'متوقف عن استقبال الطلبات (رصيد 0)'
                          : 'مؤهل لاستقبال الطلبات'}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="text-end px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200">
                      <p className="text-[11px] text-emerald-800 font-semibold">كاش مستحق للمنصة</p>
                      <p className="text-lg font-black tabular-nums text-emerald-900">
                        {Number(detail.captain?.cash_on_hand || 0).toFixed(2)} ج.م
                      </p>
                      {confirmResetCash ? (
                        <div className="mt-1 flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={resettingCash}
                            onClick={handleResetCashDue}
                            className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                          >
                            {resettingCash ? '...' : 'تأكيد التصفير'}
                          </button>
                          <button
                            type="button"
                            disabled={resettingCash}
                            onClick={() => setConfirmResetCash(false)}
                            className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-600 text-[10px] font-bold cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={Number(detail.captain?.cash_on_hand || 0) <= 0}
                          onClick={() => setConfirmResetCash(true)}
                          className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-[11px] font-bold cursor-pointer disabled:cursor-not-allowed"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>تصفير الكاش</span>
                        </button>
                      )}
                    </div>
                    <div className="text-end">
                      <p className="text-[11px] text-slate-500">الرصيد الحالي بالمحفظة</p>
                      <p
                        className={`text-2xl font-black tabular-nums ${
                          detail.balance <= 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {detail.balance} ج.م
                      </p>
                    </div>
                  </div>
                </div>

                <form
                  onSubmit={(e) => handleManualCredit(e)}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                >
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">العملية</label>
                    <select
                      value={creditDirection}
                      onChange={(e) => setCreditDirection(e.target.value as 'credit' | 'debit')}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="credit">إضافة شحن (+)</option>
                      <option value="debit">خصم (-)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">المبلغ (ج.م)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      placeholder="100"
                      value={creditAmount}
                      onChange={(e) => setCreditAmount(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">طريقة التحويل</label>
                    <select
                      value={creditMethod}
                      onChange={(e) =>
                        setCreditMethod(e.target.value as 'vodafone_cash' | 'instapay' | 'admin')
                      }
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="vodafone_cash">فودافون كاش</option>
                      <option value="instapay">إنستاباي (InstaPay)</option>
                      <option value="admin">شحن إداري مباشر</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">ملاحظة</label>
                    <input
                      type="text"
                      placeholder="مثال: تحويل فودافون كاش رقم..."
                      value={creditNote}
                      onChange={(e) => setCreditNote(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={submittingCredit}
                      className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>{submittingCredit ? 'جاري...' : 'تنفيذ'}</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Top-Up Chat Box */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <h5 className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-orange-600" />
                    شات شحن المحفظة مع الطيار ({detail.messages?.length || 0})
                  </h5>
                </div>

                <div className="p-4 space-y-3 max-h-[360px] overflow-y-auto bg-slate-50/50">
                  {(detail.messages || []).length === 0 ? (
                    <p className="text-center text-xs text-slate-400 py-6">
                      لا توجد رسائل أو إيصالات شحن من هذا الطيار حتى الآن.
                    </p>
                  ) : (
                    (detail.messages || []).map((m: any) => {
                      const isCaptain = m.sender_role === 'captain';
                      const isSystem = m.sender_role === 'system';
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${
                            isSystem ? 'items-center' : isCaptain ? 'items-start' : 'items-end'
                          }`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl p-3 text-xs space-y-2 border ${
                              isSystem
                                ? 'bg-amber-50 border-amber-200 text-amber-950 text-center'
                                : isCaptain
                                ? 'bg-white border-slate-200 text-slate-900'
                                : 'bg-slate-900 border-slate-800 text-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                              <span className="font-bold">{m.sender_name}</span>
                              <span>{m.created_at}</span>
                            </div>

                            {m.message_text && <p className="leading-relaxed whitespace-pre-wrap">{m.message_text}</p>}

                            {Number(m.claimed_amount || 0) > 0 && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <span className="px-2 py-0.5 rounded-lg bg-orange-100 text-orange-900 font-extrabold tabular-nums">
                                  المبلغ المحوّل: {m.claimed_amount} ج.م
                                </span>
                                {m.payment_method && (
                                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800 font-semibold">
                                    {m.payment_method === 'instapay' ? 'إنستاباي' : 'فودافون كاش'}
                                  </span>
                                )}
                                {m.topup_status === 'approved' && (
                                  <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 font-bold">
                                    تم الاعتماد (+{m.credited_amount} ج.م)
                                  </span>
                                )}
                                {m.topup_status === 'rejected' && (
                                  <span className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800 font-bold">
                                    مرفوض
                                  </span>
                                )}
                              </div>
                            )}

                            {m.receipt_image_url && (
                              <button
                                type="button"
                                onClick={() => setPreviewImageUrl(m.receipt_image_url)}
                                className="block cursor-pointer"
                              >
                                <img
                                  src={m.receipt_image_url}
                                  alt="إيصال التحويل"
                                  referrerPolicy="no-referrer"
                                  className="max-h-48 rounded-xl border border-slate-200 object-contain bg-slate-100"
                                />
                                <span className="text-[10px] text-orange-600 font-semibold mt-1 block">
                                  اضغط لتكبير صورة التحويل
                                </span>
                              </button>
                            )}

                            {isCaptain && m.topup_status === 'pending' && (
                              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                                <button
                                  type="button"
                                  disabled={submittingCredit}
                                  onClick={() =>
                                    handleManualCredit(undefined, {
                                      amount: Number(m.claimed_amount || creditAmount || 0),
                                      method:
                                        m.payment_method === 'instapay' ? 'instapay' : 'vodafone_cash',
                                      chatMessageId: m.id,
                                      note: `اعتماد إيصال شحن (${
                                        m.payment_method === 'instapay' ? 'إنستاباي' : 'فودافون كاش'
                                      })`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>
                                    اعتماد وإضافة {Number(m.claimed_amount || 0) > 0 ? `${m.claimed_amount} ج.م` : 'الرصيد'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRejectTopup(m.id)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 rounded-lg text-[11px] font-bold cursor-pointer"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>رفض الإيصال</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleSendReply} className="p-3 border-t border-slate-200 flex items-center gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="اكتب رداً للطيار في شات الشحن..."
                    className="flex-1 px-3 py-2 border border-slate-200 rounded-lg text-xs"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>إرسال</span>
                  </button>
                </form>
              </div>

              {/* Captain Wallet Transactions Statement */}
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <h5 className="text-xs font-extrabold text-slate-900 mb-3">
                  كشف حركات محفظة الطيار (الشحن والخصم التلقائي على الأوردرات)
                </h5>
                {(detail.transactions || []).length === 0 ? (
                  <p className="text-xs text-slate-400">لا توجد حركات مسجلة بعد.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 text-start">البيان</th>
                          <th className="py-2 text-end">المبلغ</th>
                          <th className="py-2 text-end">الرصيد قبل</th>
                          <th className="py-2 text-end">الرصيد بعد</th>
                          <th className="py-2 text-end">التاريخ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {(detail.transactions || []).map((t: any) => (
                          <tr key={t.id}>
                            <td className="py-2 text-slate-800">{t.note_ar}</td>
                            <td
                              className={`py-2 text-end font-extrabold ${
                                t.direction === 'credit' ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {t.direction === 'credit' ? '+' : '-'}
                              {t.amount} ج.م
                            </td>
                            <td className="py-2 text-end text-slate-500">{t.balance_before}</td>
                            <td className="py-2 text-end font-bold text-slate-900">{t.balance_after}</td>
                            <td className="py-2 text-end text-slate-400">{t.created_at}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Receipt Image Lightbox Modal */}
      {previewImageUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPreviewImageUrl(null)}
        >
          <div className="bg-white rounded-2xl p-3 max-w-2xl max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-2">
              <span className="text-xs font-bold text-slate-800">معاينة صورة إيصال التحويل</span>
              <button
                type="button"
                onClick={() => setPreviewImageUrl(null)}
                className="px-2.5 py-1 text-xs bg-slate-100 rounded-lg font-bold"
              >
                إغلاق
              </button>
            </div>
            <img
              src={previewImageUrl}
              alt="إيصال التحويل"
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[75vh] rounded-xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
