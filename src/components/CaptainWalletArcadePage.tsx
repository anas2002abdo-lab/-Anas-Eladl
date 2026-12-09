import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Car,
  CheckCircle2,
  Copy,
  ImagePlus,
  MessageCircle,
  Package,
  QrCode,
  RefreshCw,
  Send,
  ShoppingBag,
  Smartphone,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';

interface Props {
  captainId: string;
  captainName: string;
  lang: 'ar' | 'en';
  onNotify: (msg: string) => void;
  onBalanceChange?: (balance: number) => void;
}

type WalletFilter = 'all' | 'debit' | 'credit';

export const CaptainWalletArcadePage: React.FC<Props> = ({
  captainId,
  captainName,
  onNotify,
  onBalanceChange,
}) => {
  const [view, setView] = useState<'wallet' | 'chat'>('wallet');
  const [filter, setFilter] = useState<WalletFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [balance, setBalance] = useState<number>(0);
  const [isZeroBlocked, setIsZeroBlocked] = useState<boolean>(false);
  const [unreadChat, setUnreadChat] = useState<number>(0);
  const [pendingTopups, setPendingTopups] = useState<number>(0);
  const [transactions, setTransactions] = useState<Array<Record<string, any>>>([]);
  const [messages, setMessages] = useState<Array<Record<string, any>>>([]);
  const [paymentSettings, setPaymentSettings] = useState<Record<string, any>>({});

  // Chat & "اشحن المحفظة" panel state
  const [showTopupSheet, setShowTopupSheet] = useState(false);
  const [topupMethod, setTopupMethod] = useState<'vodafone_cash' | 'instapay'>('vodafone_cash');
  const [topupAmount, setTopupAmount] = useState('');
  const [topupReceiptUrl, setTopupReceiptUrl] = useState('');
  const [topupNote, setTopupNote] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatQuickReceipt, setChatQuickReceipt] = useState('');
  const [sending, setSending] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const loadWalletAndChat = async (silent = false) => {
    if (!captainId) return;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const [walletRes, chatRes] = await Promise.all([
        api.getCaptainWallet(captainId),
        api.getCaptainWalletChat(captainId),
      ]);
      const bal = Number(walletRes.balance ?? chatRes.balance ?? 0);
      setBalance(bal);
      setIsZeroBlocked(Boolean(walletRes.is_blocked_zero_balance || bal <= 0));
      setUnreadChat(Number(walletRes.unread_chat_count || 0));
      setPendingTopups(Number(walletRes.pending_topups_count || 0));
      setTransactions(Array.isArray(walletRes.transactions) ? walletRes.transactions : []);
      setMessages(Array.isArray(chatRes.messages) ? chatRes.messages : []);
      setPaymentSettings(walletRes.payment_settings || chatRes.payment_settings || {});
      onBalanceChange?.(bal);
    } catch (err: any) {
      if (!silent) onNotify(err?.message || 'تعذر تحميل بيانات المحفظة');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadWalletAndChat(false);
    const t = window.setInterval(() => loadWalletAndChat(true), 12000);
    return () => window.clearInterval(t);
  }, [captainId]);

  useEffect(() => {
    if (view === 'chat') {
      window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 80);
    }
  }, [view, messages.length]);

  const totals = useMemo(() => {
    let credited = 0;
    let deducted = 0;
    let debitCount = 0;
    let creditCount = 0;
    for (const tx of transactions) {
      const amt = Math.abs(Number(tx.amount || 0));
      if (tx.direction === 'credit') {
        credited += amt;
        creditCount += 1;
      } else {
        deducted += amt;
        debitCount += 1;
      }
    }
    return {
      credited: Number(credited.toFixed(2)),
      deducted: Number(deducted.toFixed(2)),
      debitCount,
      creditCount,
    };
  }, [transactions]);

  const visibleTransactions = useMemo(() => {
    if (filter === 'all') return transactions;
    return transactions.filter((t) => (filter === 'credit' ? t.direction === 'credit' : t.direction !== 'credit'));
  }, [transactions, filter]);

  const handleImageFile = (file: File | undefined, target: 'sheet' | 'chat') => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('يرجى اختيار ملف صورة صالح');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      onNotify('حجم الصورة كبير جداً (الحد الأقصى 4 ميجابايت)');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (target === 'sheet') setTopupReceiptUrl(dataUrl);
      else setChatQuickReceipt(dataUrl);
      onNotify('تم إرفاق صورة إيصال التحويل بنجاح');
    };
    reader.readAsDataURL(file);
  };

  const handleSendTopupFromSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(topupAmount);
    if ((!Number.isFinite(numericAmt) || numericAmt <= 0) && !topupReceiptUrl) {
      onNotify('أدخل مبلغ التحويل وأرفق صورة الإيصال أولاً');
      return;
    }
    if (!topupReceiptUrl) {
      onNotify('يرجى إرفاق صورة إيصال التحويل لتتمكن الإدارة من تأكيده');
      return;
    }
    setSending(true);
    try {
      const methodLabel = topupMethod === 'instapay' ? 'إنستا باي' : 'فودافون كاش';
      await api.sendCaptainWalletChat(captainId, {
        claimed_amount: Number.isFinite(numericAmt) && numericAmt > 0 ? numericAmt : undefined,
        payment_method: topupMethod,
        receipt_image_url: topupReceiptUrl,
        message_text:
          topupNote.trim() ||
          `تم تحويل ${Number.isFinite(numericAmt) && numericAmt > 0 ? `${numericAmt} ج.م` : 'مبلغ الشحن'} عبر ${methodLabel} ومرفق صورة إيصال التحويل.`,
      });
      setTopupAmount('');
      setTopupReceiptUrl('');
      setTopupNote('');
      setShowTopupSheet(false);
      onNotify('تم إرسال صورة التحويل والمبلغ للإدارة في الشات');
      await loadWalletAndChat(true);
    } catch (err: any) {
      onNotify(err?.message || 'فشل إرسال إيصال التحويل');
    } finally {
      setSending(false);
    }
  };

  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() && !chatQuickReceipt) return;
    setSending(true);
    try {
      await api.sendCaptainWalletChat(captainId, {
        message_text: chatInput.trim() || (chatQuickReceipt ? 'مرفق صورة إيصال التحويل' : ''),
        receipt_image_url: chatQuickReceipt || undefined,
        payment_method: chatQuickReceipt ? topupMethod : undefined,
      });
      setChatInput('');
      setChatQuickReceipt('');
      await loadWalletAndChat(true);
    } catch (err: any) {
      onNotify(err?.message || 'فشل إرسال الرسالة');
    } finally {
      setSending(false);
    }
  };

  const getTxVisual = (tx: Record<string, any>) => {
    const isCredit = tx.direction === 'credit';
    const refType = String(tx.reference_type || '');
    if (isCredit) {
      return {
        icon: ArrowDownLeft,
        iconBg: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
        title:
          tx.note_ar ||
          `شحن رصيد من الإدارة (${tx.payment_method === 'instapay' ? 'إنستا باي' : 'فودافون كاش'})`,
        typeLabel: 'إضافة رصيد من الإدارة',
      };
    }
    if (refType === 'ride') {
      return {
        icon: Car,
        iconBg: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
        title: tx.note_ar || `عمولة مشوار ${tx.reference_number ? `#${tx.reference_number}` : ''}`,
        typeLabel: 'مشوار مكتمل',
      };
    }
    if (refType === 'parcel' || refType === 'cargo_move') {
      return {
        icon: Package,
        iconBg: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
        title: tx.note_ar || `عمولة طرد / نقل ${tx.reference_number ? `#${tx.reference_number}` : ''}`,
        typeLabel: 'طرد / نقل مكتمل',
      };
    }
    return {
      icon: ShoppingBag,
      iconBg: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
      title: tx.note_ar || `عمولة أوردر ${tx.reference_number ? `#${tx.reference_number}` : ''}`,
      typeLabel: 'أوردر مكتمل',
    };
  };

  const energyPct = Math.max(0, Math.min(100, Math.round((balance / 200) * 100)));

  if (loading) {
    return (
      <div className="bg-slate-950 text-white rounded-3xl p-8 flex flex-col items-center justify-center min-h-[420px] gap-3">
        <RefreshCw className="w-7 h-7 animate-spin text-amber-400" />
        <p className="text-sm font-bold text-slate-300">جاري تحميل محفظة الطيار...</p>
      </div>
    );
  }

  // ===================== CHAT VIEW (شات بين الإدارة والطيار + زر اشحن المحفظة) =====================
  if (view === 'chat') {
    return (
      <div className="bg-slate-950 text-white rounded-3xl border border-slate-800 overflow-hidden shadow-xl flex flex-col min-h-[600px] max-h-[78vh]">
        {/* Chat Top Header with Back + "اشحن المحفظة" Button */}
        <div className="px-4 py-3.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setView('wallet')}
              className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center shrink-0 transition-colors"
              aria-label="العودة للمحفظة"
            >
              <ArrowRight className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                شات الإدارة وشحن المحفظة
              </h3>
              <p className="text-xs text-slate-400 truncate tabular-nums">
                رصيدك الحالي:{' '}
                <span className={balance <= 0 ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                  {balance.toFixed(2)} ج.م
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowTopupSheet((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-extrabold min-h-[42px] whitespace-nowrap shadow-sm transition-colors"
            >
              <Wallet className="w-4 h-4" />
              <span>اشحن المحفظة</span>
            </button>
            <button
              type="button"
              onClick={() => loadWalletAndChat(true)}
              className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0"
              aria-label="تحديث الشات"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Inline "اشحن المحفظة" Panel (Vodafone Cash + InstaPay identical to Customer Checkout) */}
        {showTopupSheet && (
          <div className="bg-slate-900 border-b border-slate-700 p-4 space-y-3 overflow-y-auto max-h-[60vh]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-white">بيانات شحن المحفظة (فودافون كاش / إنستا باي)</h4>
                <p className="text-xs text-slate-400">
                  حوّل المبلغ ثم أرفق صورة التحويل أدناه لتصل مباشرة للمحاسب في الشات
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTopupSheet(false)}
                className="w-9 h-9 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendTopupFromSheet} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Vodafone Cash Card */}
                {paymentSettings?.vodafone_cash_enabled !== false && (
                  <div
                    onClick={() => setTopupMethod('vodafone_cash')}
                    className={`rounded-2xl border p-3.5 cursor-pointer transition-all space-y-2.5 ${
                      topupMethod === 'vodafone_cash'
                        ? 'bg-red-950/50 border-red-500 ring-1 ring-red-500'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-white flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-red-400" />
                        <span>فودافون كاش (Vodafone Cash)</span>
                      </span>
                      <input
                        type="radio"
                        name="cap_topup_method"
                        checked={topupMethod === 'vodafone_cash'}
                        onChange={() => setTopupMethod('vodafone_cash')}
                        className="accent-red-500"
                      />
                    </div>
                    <p className="text-xs text-slate-300">
                      {paymentSettings?.vodafone_cash_instructions_ar ||
                        'حوّل المبلغ على رقم فودافون كاش ثم أرفق صورة إيصال التحويل'}
                    </p>
                    <div className="flex items-center justify-between gap-2 bg-slate-950 border border-red-500/30 rounded-xl p-2.5">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-400">رقم فودافون كاش للتحويل:</div>
                        <div dir="ltr" className="text-sm font-mono font-extrabold text-white text-left tabular-nums">
                          {paymentSettings?.vodafone_cash_number || 'لم يتم إضافة الرقم بعد من لوحة التحكم'}
                        </div>
                      </div>
                      {paymentSettings?.vodafone_cash_number && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            navigator.clipboard?.writeText(String(paymentSettings.vodafone_cash_number));
                            onNotify(`تم نسخ رقم فودافون كاش: ${paymentSettings.vodafone_cash_number}`);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>نسخ</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* InstaPay Card */}
                {paymentSettings?.instapay_enabled !== false && (
                  <div
                    onClick={() => setTopupMethod('instapay')}
                    className={`rounded-2xl border p-3.5 cursor-pointer transition-all space-y-2.5 ${
                      topupMethod === 'instapay'
                        ? 'bg-indigo-950/60 border-indigo-400 ring-1 ring-indigo-400'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-white flex items-center gap-2">
                        <QrCode className="w-4 h-4 text-indigo-400" />
                        <span>إنستا باي (InstaPay)</span>
                      </span>
                      <input
                        type="radio"
                        name="cap_topup_method"
                        checked={topupMethod === 'instapay'}
                        onChange={() => setTopupMethod('instapay')}
                        className="accent-indigo-400"
                      />
                    </div>
                    <p className="text-xs text-slate-300">
                      {paymentSettings?.instapay_instructions_ar ||
                        'امسح باركود إنستا باي أو انسخ الرابط وحوّل المبلغ ثم أرفق صورة التحويل'}
                    </p>

                    {paymentSettings?.instapay_qr_image_url ? (
                      <div className="flex justify-center">
                        <div className="bg-white rounded-xl p-2 border border-indigo-300/60">
                          <img
                            src={paymentSettings.instapay_qr_image_url}
                            alt="InstaPay QR"
                            referrerPolicy="no-referrer"
                            className="w-32 h-32 object-contain"
                          />
                        </div>
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 bg-slate-950 border border-indigo-400/30 rounded-xl p-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] text-slate-400">رابط / عنوان إنستا باي:</div>
                        <div dir="ltr" className="text-xs font-mono font-bold text-indigo-200 break-all text-left">
                          {paymentSettings?.instapay_link || 'لم يتم إضافة الرابط بعد من لوحة التحكم'}
                        </div>
                      </div>
                      {paymentSettings?.instapay_link && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            navigator.clipboard?.writeText(String(paymentSettings.instapay_link));
                            onNotify(`تم نسخ رابط إنستا باي: ${paymentSettings.instapay_link}`);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>نسخ</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300">المبلغ المحوّل (ج.م)</label>
                  <input
                    type="number"
                    min="1"
                    step="0.5"
                    value={topupAmount}
                    onChange={(e) => setTopupAmount(e.target.value)}
                    placeholder="مثال: 200"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-bold tabular-nums focus:outline-none focus:border-emerald-400"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300">ملاحظة للمحاسب (اختياري)</label>
                  <input
                    type="text"
                    value={topupNote}
                    onChange={(e) => setTopupNote(e.target.value)}
                    placeholder="مثال: رقم المحفظة المحوّل منها"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
                {topupReceiptUrl ? (
                  <div className="flex items-center gap-3">
                    <img
                      src={topupReceiptUrl}
                      alt="إيصال التحويل"
                      referrerPolicy="no-referrer"
                      className="w-20 h-20 object-cover rounded-xl border border-slate-700"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-emerald-400">تم إرفاق صورة التحويل وجاهزة للإرسال</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        سيصل الإيصال مباشرة للمحاسب لإضافة الرصيد في محفظتك
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTopupReceiptUrl('')}
                      className="p-2 rounded-lg bg-rose-500/15 text-rose-400 hover:bg-rose-500/25"
                      aria-label="حذف الصورة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <label className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl border border-dashed border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-300 text-xs sm:text-sm font-bold cursor-pointer transition-colors">
                    <Upload className="w-4 h-4" />
                    <span>إرفاق صورة التحويل بعد التحويل (إلزامي)</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        handleImageFile(e.target.files?.[0], 'sheet');
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>

              <button
                type="submit"
                disabled={sending}
                className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-sm font-extrabold flex items-center justify-center gap-2 transition-colors min-h-[46px]"
              >
                <Send className="w-4 h-4" />
                <span>{sending ? 'جاري الإرسال...' : 'إرسال صورة التحويل والمبلغ للإدارة في الشات'}</span>
              </button>
            </form>
          </div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-950">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4 space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-emerald-400">
                <MessageCircle className="w-7 h-7" />
              </div>
              <p className="text-sm font-bold text-white">مرحباً كابتن {captainName}</p>
              <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
                اضغط على زر «اشحن المحفظة» في الأعلى لعرض رقم فودافون كاش ورابط وباركود إنستا باي، ثم أرفق صورة التحويل والمبلغ هنا ليضيف المحاسب الرصيد لمحفظتك فوراً.
              </p>
              <button
                type="button"
                onClick={() => setShowTopupSheet(true)}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold"
              >
                اشحن المحفظة (فودافون كاش / إنستا باي)
              </button>
            </div>
          ) : (
            messages.map((m) => {
              const role = String(m.sender_role || 'captain');
              const isMe = role === 'captain';
              const isSys = role === 'system';
              const status = String(m.topup_status || 'none');
              const claimed = Number(m.claimed_amount || 0);
              const credited = Number(m.credited_amount || 0);

              if (isSys) {
                return (
                  <div key={m.id} className="flex justify-center">
                    <div className="max-w-md px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs text-center font-semibold">
                      {m.message_text}
                    </div>
                  </div>
                );
              }

              return (
                <div key={m.id} className={`flex ${isMe ? 'justify-start' : 'justify-end'}`}>
                  <div
                    className={`max-w-[84%] sm:max-w-[70%] rounded-2xl p-3.5 space-y-2 border ${
                      isMe
                        ? 'bg-slate-900 border-slate-800 text-white'
                        : 'bg-emerald-950/60 border-emerald-500/30 text-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className={`font-bold ${isMe ? 'text-amber-300' : 'text-emerald-400'}`}>
                        {isMe ? 'أنت' : m.sender_name || 'المحاسب / الإدارة'}
                      </span>
                      <span className="text-slate-400 tabular-nums">{String(m.created_at || '').slice(0, 16)}</span>
                    </div>

                    {claimed > 0 && (
                      <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                        <span className="text-emerald-400 tabular-nums">+{claimed.toFixed(2)} ج.م</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-300">
                          {m.payment_method === 'instapay' ? 'إنستا باي' : 'فودافون كاش'}
                        </span>
                        {status === 'approved' && (
                          <span className="text-emerald-300 font-bold">
                            · تمت الإضافة (+{(credited || claimed).toFixed(2)} ج.م)
                          </span>
                        )}
                        {status === 'pending' && <span className="text-amber-300 font-bold">· قيد مراجعة المحاسب</span>}
                        {status === 'rejected' && <span className="text-rose-400 font-bold">· مرفوض</span>}
                      </div>
                    )}

                    {m.receipt_image_url && (
                      <button
                        type="button"
                        onClick={() => setLightboxImg(String(m.receipt_image_url))}
                        className="block rounded-xl overflow-hidden border border-slate-700 hover:opacity-95"
                      >
                        <img
                          src={String(m.receipt_image_url)}
                          alt="صورة إيصال التحويل"
                          referrerPolicy="no-referrer"
                          className="max-h-56 w-auto object-cover"
                        />
                      </button>
                    )}

                    {m.message_text && (
                      <p className="text-xs sm:text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                        {m.message_text}
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Chat Bottom Composer */}
        <form onSubmit={handleSendChatMessage} className="p-3 bg-slate-900 border-t border-slate-800 space-y-2">
          {chatQuickReceipt && (
            <div className="flex items-center gap-2.5 bg-slate-950 border border-slate-800 rounded-xl p-2">
              <img
                src={chatQuickReceipt}
                alt="مرفق التحويل"
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-lg object-cover"
              />
              <span className="text-xs font-bold text-emerald-400 flex-1">تم إرفاق صورة التحويل</span>
              <button
                type="button"
                onClick={() => setChatQuickReceipt('')}
                className="p-1.5 text-rose-400 hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <label
              className="w-11 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-400 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
              title="إرفاق صورة التحويل"
            >
              <ImagePlus className="w-5 h-5" />
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handleImageFile(e.target.files?.[0], 'chat');
                  e.target.value = '';
                }}
              />
            </label>
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="اكتب رسالة للإدارة أو المحاسب..."
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 min-h-[44px]"
            />
            <button
              type="submit"
              disabled={sending || (!chatInput.trim() && !chatQuickReceipt)}
              className="px-4 h-11 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Send className="w-4 h-4" />
              <span>إرسال</span>
            </button>
          </div>
        </form>

        {/* Image Lightbox */}
        {lightboxImg && (
          <div
            onClick={() => setLightboxImg(null)}
            className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          >
            <img
              src={lightboxImg}
              alt="إيصال التحويل"
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[85vh] rounded-2xl border border-slate-700 object-contain"
            />
          </div>
        )}
      </div>
    );
  }

  // ===================== MAIN STANDALONE ARCADE WALLET VIEW =====================
  return (
    <div className="space-y-4">
      {/* Arcade Balance HUD Container */}
      <section className="bg-slate-950 text-white rounded-3xl border border-slate-800 p-5 sm:p-6 shadow-xl space-y-5">
        {/* Top Row: Title + Dedicated "شات الإدارة" Button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center border shrink-0 ${
                isZeroBlocked
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-400'
                  : 'bg-amber-400/15 border-amber-400/30 text-amber-300'
              }`}
            >
              <Wallet className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-400">محفظة الطيار المستقلة · {captainName}</p>
              <h3 className="text-base sm:text-lg font-extrabold text-white truncate">
                {isZeroBlocked ? 'المحفظة فارغة — متوقف عن الطلبات' : 'رصيد التشغيل والعمولات'}
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setView('chat')}
              className="relative inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-extrabold min-h-[44px] whitespace-nowrap transition-colors shadow-sm"
            >
              <MessageCircle className="w-4 h-4" />
              <span>شات الإدارة والشحن</span>
              {(unreadChat > 0 || pendingTopups > 0) && (
                <span className="px-1.5 py-0.5 rounded-md bg-slate-950 text-amber-300 text-[11px] font-black tabular-nums">
                  {unreadChat > 0 ? unreadChat : pendingTopups}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => loadWalletAndChat(true)}
              aria-label="تحديث الرصيد"
              className="w-11 h-11 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 flex items-center justify-center shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Giant Game-Style Scoreboard Balance Display */}
        <div
          className={`rounded-2xl p-5 border ${
            isZeroBlocked
              ? 'bg-rose-950/50 border-rose-500/40'
              : 'bg-slate-900/90 border-slate-800'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold text-slate-400">الرصيد المتاح الآن</p>
              <div className="flex items-baseline gap-2 mt-1">
                <span
                  className={`text-4xl sm:text-5xl font-black tracking-tight tabular-nums ${
                    isZeroBlocked ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {balance.toFixed(2)}
                </span>
                <span className="text-base font-extrabold text-slate-300">ج.م</span>
              </div>
            </div>

            <div className="flex items-center gap-5 text-xs tabular-nums border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-800">
              <div>
                <p className="text-slate-400">رصيد مضاف من الإدارة (+)</p>
                <p className="text-base font-black text-emerald-400 mt-0.5">
                  +{totals.credited.toFixed(2)} ج.م
                </p>
              </div>
              <div className="h-8 w-px bg-slate-800" />
              <div>
                <p className="text-slate-400">عمولات الأوردرات والمشاوير (-)</p>
                <p className="text-base font-black text-rose-400 mt-0.5">
                  -{totals.deducted.toFixed(2)} ج.م
                </p>
              </div>
            </div>
          </div>

          {/* Game Energy Gauge */}
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className={isZeroBlocked ? 'text-rose-300' : 'text-slate-300'}>
                {isZeroBlocked ? 'مؤشر الرصيد: 0% — الحساب متوقف عن استقبال الطلبات' : 'مؤشر رصيد التشغيل'}
              </span>
              <span className="text-slate-400 tabular-nums">{energyPct}%</span>
            </div>
            <div className="w-full h-3 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  isZeroBlocked
                    ? 'bg-rose-500'
                    : energyPct < 25
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.max(balance > 0 ? 6 : 0, energyPct)}%` }}
              />
            </div>
          </div>

          {isZeroBlocked && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-rose-500/15 border border-rose-500/40 p-3.5">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <p className="text-xs font-bold text-rose-100 leading-relaxed">
                  وصل رصيدك إلى 0 ج.م وتم إيقاف استقبال الطلبات تلقائياً. افتح شات الإدارة واضغط «اشحن المحفظة» للتحويل عبر فودافون كاش أو إنستا باي وإرسال صورة التحويل.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setView('chat');
                  setShowTopupSheet(true);
                }}
                className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold whitespace-nowrap"
              >
                اشحن المحفظة الآن
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Activity Ledger: Red Negative Order/Ride Commissions & Green Positive Admin Top-Ups */}
      <section className="bg-slate-950 text-white rounded-3xl border border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm sm:text-base font-extrabold text-white">
              سجل الأوردرات والمشاوير والشحنات
            </h4>
            <p className="text-xs text-slate-400 mt-0.5">
              العمولة المخصومة تظهر بالسالب باللون الأحمر · الرصيد المضاف من الإدارة يظهر بالموجب باللون الأخضر
            </p>
          </div>

          {/* Interactive Filter Control */}
          <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                filter === 'all' ? 'bg-white text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              الكل ({transactions.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('debit')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                filter === 'debit' ? 'bg-rose-500 text-white' : 'text-rose-400 hover:text-rose-300'
              }`}
            >
              العمولات ({totals.debitCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('credit')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                filter === 'credit' ? 'bg-emerald-500 text-slate-950' : 'text-emerald-400 hover:text-emerald-300'
              }`}
            >
              الشحنات ({totals.creditCount})
            </button>
          </div>
        </div>

        {visibleTransactions.length === 0 ? (
          <div className="py-10 text-center space-y-2 border-t border-slate-800/80">
            <CheckCircle2 className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-bold text-slate-300">لا توجد حركات مسجلة في هذا القسم بعد</p>
            <p className="text-xs text-slate-500">
              عند إتمام أي أوردر أو مشوار ستُخصم عمولته هنا بالسالب باللون الأحمر، وعند شحن الرصيد من الإدارة سيظهر بالموجب باللون الأخضر.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {visibleTransactions.map((tx) => {
              const isCredit = tx.direction === 'credit';
              const amount = Math.abs(Number(tx.amount || 0));
              const after = Number(tx.balance_after || 0);
              const vis = getTxVisual(tx);
              const Icon = vis.icon;

              return (
                <div
                  key={tx.id}
                  className="py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${vis.iconBg}`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-white truncate">{vis.title}</p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        <span>{vis.typeLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>الرصيد بعدها: {after.toFixed(2)} ج.م</span>
                        {tx.created_at && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{String(tx.created_at).slice(0, 16)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Signed Scoreboard Delta: GREEN + or RED - */}
                  <div className="text-left shrink-0 tabular-nums">
                    <div
                      dir="ltr"
                      className={`text-base sm:text-lg font-black flex items-center gap-1 ${
                        isCredit ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {isCredit ? (
                        <ArrowDownLeft className="w-4 h-4 shrink-0" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {isCredit ? '+' : '-'}
                        {amount.toFixed(2)}
                      </span>
                      <span className="text-xs font-bold">ج.م</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
