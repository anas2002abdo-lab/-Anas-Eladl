import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Flag,
  Headphones,
  Heart,
  Hourglass,
  ImagePlus,
  Send,
  Settings,
  Store,
  Trash2,
  X,
  EyeOff,
} from 'lucide-react';
import {
  conditionLabel,
  listingImages,
  marketApi,
  relativeTimeAr,
  type MarketAdminOverview,
  type MarketListing,
  type MarketMessage,
  type MarketSupportThread,
} from './marketApi.ts';

/**
 * إدارة «سوق اطلبها» على الويب — نفس تحكم تطبيق الإدارة (شغل أحمد):
 * إعدادات مدة العرض ومدة المسح بعد التوقف، إعلانات معلقة موافقة/رفض بسبب،
 * منشورة إيقاف/حذف، بلاغات، ومحادثات دعم السوق والرد عليها باسم أحمد.
 */

interface Props {
  onNotify: (msg: string) => void;
  onRefreshOverview?: () => Promise<void>;
}

type Tab = 'pending' | 'approved' | 'reports' | 'support' | 'settings';

export const MarketAdminPanel: React.FC<Props> = ({ onNotify, onRefreshOverview }) => {
  const [data, setData] = useState<MarketAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('pending');
  const [displayDays, setDisplayDays] = useState('');
  const [purgeDays, setPurgeDays] = useState('');
  const [saving, setSaving] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<MarketListing | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [thread, setThread] = useState<MarketSupportThread | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const overview = await marketApi.adminOverview();
      setData(overview);
      setDisplayDays(String(overview.settings?.display_days ?? ''));
      setPurgeDays(String(overview.settings?.purge_after_days ?? ''));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, doneMsg: string) => {
    try {
      await fn();
      onNotify(doneMsg);
      await load();
      await onRefreshOverview?.();
    } catch (e) {
      onNotify((e as Error).message);
    }
  };

  const pending = data?.pending || [];
  const approved = data?.approved || [];
  const reports = data?.reports || [];
  const support = data?.support || [];
  const openReports = reports.filter((r) => r.status === 'open').length;

  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'pending', label: `معلقة (${pending.length})`, icon: <Hourglass className="w-4 h-4" /> },
    { key: 'approved', label: `منشورة (${approved.length})`, icon: <Store className="w-4 h-4" /> },
    { key: 'reports', label: `بلاغات (${openReports})`, icon: <Flag className="w-4 h-4" /> },
    { key: 'support', label: `دعم السوق (${support.length})`, icon: <Headphones className="w-4 h-4" /> },
    { key: 'settings', label: 'الإعدادات', icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-l from-red-700 to-red-600 rounded-2xl p-5 text-white">
        <h3 className="text-lg font-black flex items-center gap-2">
          <Store className="w-5 h-5" />
          سوق اطلبها
        </h3>
        <p className="text-xs text-white/85 mt-1">
          مراجعة الإعلانات والبلاغات ودعم السوق — أحمد مسؤول السوق. الإعلان ما يظهرش للناس غير بعد الموافقة.
        </p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-extrabold whitespace-nowrap border ${
              tab === t.key
                ? 'bg-gradient-to-l from-red-600 to-orange-500 text-white border-transparent'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-orange-50'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-center text-sm text-slate-500 py-12">جاري تحميل بيانات السوق...</p>
      ) : error ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm text-slate-600">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="px-5 py-2 rounded-full border border-orange-200 text-orange-700 text-sm font-bold"
          >
            حاول تاني
          </button>
        </div>
      ) : tab === 'settings' ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5 max-w-xl">
          <div>
            <label className="font-black text-slate-900 text-sm">مدة عرض الإعلان بعد الموافقة (بالأيام)</label>
            <p className="text-xs text-slate-500 mt-0.5">بعدها الإعلان ينتهي ويتوقف عرضه في السوق.</p>
            <input
              type="number"
              min="1"
              value={displayDays}
              onChange={(e) => setDisplayDays(e.target.value)}
              className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold tabular-nums outline-none focus:border-orange-300"
            />
          </div>
          <div>
            <label className="font-black text-slate-900 text-sm">مدة المسح النهائي بعد التوقف (بالأيام)</label>
            <p className="text-xs text-slate-500 mt-0.5">
              الإعلان اللي اتباع أو انتهى أو اترفض أو اتوقف يتمسح خالص بصوره بعد المدة دي.
            </p>
            <input
              type="number"
              min="0"
              value={purgeDays}
              onChange={(e) => setPurgeDays(e.target.value)}
              className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold tabular-nums outline-none focus:border-orange-300"
            />
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              const d = Number(displayDays);
              const p = Number(purgeDays);
              if (!Number.isInteger(d) || d <= 0 || !Number.isInteger(p) || p < 0)
                return onNotify('اكتب مدة العرض ومدة المسح بالأيام أرقام صحيحة');
              setSaving(true);
              try {
                await marketApi.updateSettings(d, p);
                onNotify('اتحفظت إعدادات السوق');
                await load();
              } catch (e) {
                onNotify((e as Error).message);
              } finally {
                setSaving(false);
              }
            }}
            className="px-8 py-3 rounded-full bg-gradient-to-l from-red-600 to-orange-500 text-white font-black disabled:opacity-60"
          >
            {saving ? 'جاري الحفظ...' : 'حفظ إعدادات السوق'}
          </button>
        </div>
      ) : tab === 'pending' || tab === 'approved' ? (
        <div className="space-y-4">
          {(tab === 'pending' ? pending : approved).length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              {tab === 'pending' ? 'مفيش إعلانات معلقة — السوق نضيف' : 'مفيش إعلانات منشورة دلوقتي'}
            </div>
          ) : (
            (tab === 'pending' ? pending : approved).map((m) => (
              <AdminListingCard
                key={m.id}
                listing={m}
                pending={tab === 'pending'}
                onApprove={() => void act(() => marketApi.moderate(m.id, 'approved'), 'اتنشر الإعلان في السوق')}
                onReject={() => {
                  setRejectTarget(m);
                  setRejectReason('');
                }}
                onHide={() => {
                  if (window.confirm(`إيقاف عرض «${m.title}» في السوق فورًا؟`))
                    void act(() => marketApi.moderate(m.id, 'hidden'), 'اتوقف عرض الإعلان');
                }}
                onDelete={() => {
                  if (window.confirm(`حذف «${m.title}» نهائيًا بصوره ومحادثاته؟ مش هينفع يرجع.`))
                    void act(() => marketApi.remove(m.id), 'اتحذف الإعلان نهائيًا');
                }}
              />
            ))
          )}
        </div>
      ) : tab === 'reports' ? (
        <div className="space-y-3">
          {reports.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              مفيش بلاغات
            </div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-2xl p-4">
                <div className="flex items-center gap-2">
                  <Flag className="w-4.5 h-4.5 text-red-600" />
                  <span className="font-black text-slate-900 flex-1">{r.listing_title || 'إعلان'}</span>
                  <span className={`text-xs font-black ${r.status === 'open' ? 'text-red-600' : 'text-slate-400'}`}>
                    {r.status === 'open' ? 'مفتوح' : r.status === 'resolved' ? 'اتحل' : 'اترفض'}
                  </span>
                </div>
                <p className="text-sm text-slate-600 mt-2">السبب: {r.reason}</p>
                <p className="text-xs text-slate-400 mt-1">
                  بلّغ عنه: {r.reporter_name || ''} · {relativeTimeAr(r.created_at)}
                </p>
                {r.status === 'open' && (
                  <div className="flex gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() => void act(() => marketApi.updateReport(r.id, 'resolved'), 'اتعلّم البلاغ إنه اتحل')}
                      className="px-5 py-2 rounded-full bg-emerald-600 text-white text-sm font-black"
                    >
                      اتحل
                    </button>
                    <button
                      type="button"
                      onClick={() => void act(() => marketApi.updateReport(r.id, 'dismissed'), 'اترفض البلاغ')}
                      className="px-5 py-2 rounded-full border border-slate-200 text-slate-700 text-sm font-extrabold"
                    >
                      رفض البلاغ
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {support.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              مفيش محادثات دعم لسه
            </div>
          ) : (
            support.map((t) => (
              <button
                key={t.customer_id || t.id}
                type="button"
                onClick={() => setThread(t)}
                className="w-full bg-white border border-slate-200 rounded-2xl p-4 flex items-center gap-3 text-start hover:bg-orange-50/50"
              >
                <span className="w-11 h-11 rounded-full bg-gradient-to-l from-red-600 to-orange-500 text-white font-black flex items-center justify-center shrink-0">
                  {(t.customer_name || 'ع').trim().charAt(0)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-black text-slate-900">{t.customer_name || 'عميل اطلبها'}</span>
                  <span className="block text-xs text-slate-500 truncate">{t.last_message || ''}</span>
                </span>
                {!!t.unread && (
                  <span className="bg-red-600 text-white text-xs font-black px-2 py-0.5 rounded-full">{t.unread}</span>
                )}
              </button>
            ))
          )}
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white w-full max-w-md rounded-3xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-black text-slate-900">رفض الإعلان</h3>
              <button type="button" onClick={() => setRejectTarget(null)} className="p-2 rounded-full hover:bg-orange-50">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              «{rejectTarget.title}» — اكتب سبب الرفض، هيوصل لصاحب الإعلان في «إعلاناتي».
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="مثال: الصور مش واضحة، أو الوصف فيه رقم تليفون"
              className="w-full border border-slate-200 rounded-2xl px-4 py-3 text-sm outline-none focus:border-orange-300"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  if (!rejectReason.trim()) return onNotify('اكتب سبب الرفض الأول عشان يوصل لصاحب الإعلان');
                  const target = rejectTarget;
                  setRejectTarget(null);
                  await act(
                    () => marketApi.moderate(target.id, 'rejected', rejectReason.trim()),
                    'اترفض الإعلان ووصل السبب لصاحبه'
                  );
                }}
                className="flex-1 py-3 rounded-full bg-red-600 text-white font-black"
              >
                رفض الإعلان
              </button>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="flex-1 py-3 rounded-full border border-slate-200 font-extrabold text-slate-700"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {thread && (
        <SupportThread
          thread={thread}
          onNotify={onNotify}
          onClose={() => {
            setThread(null);
            void load();
          }}
        />
      )}
    </div>
  );
};

const AdminListingCard: React.FC<{
  listing: MarketListing;
  pending: boolean;
  onApprove: () => void;
  onReject: () => void;
  onHide: () => void;
  onDelete: () => void;
}> = ({ listing: m, pending, onApprove, onReject, onHide, onDelete }) => {
  const images = listingImages(m);
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4">
      <div className="flex gap-3 items-start">
        {images.length ? (
          <img src={images[0]} alt={m.title} referrerPolicy="no-referrer" className="w-20 h-20 rounded-2xl object-cover shrink-0" />
        ) : (
          <div className="w-20 h-20 rounded-2xl bg-orange-50 flex items-center justify-center text-orange-300 shrink-0">
            <ImagePlus className="w-7 h-7" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="font-black text-slate-900">{m.title}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {m.seller_name} · {m.category_ar} · {conditionLabel(m.condition)} · {m.zone_name} ·{' '}
            {relativeTimeAr(m.created_at)}
          </div>
          <div className="text-sm font-black text-orange-600 mt-1 flex items-center gap-2 flex-wrap">
            <span className="tabular-nums">
              {Number(m.price || 0).toLocaleString('en-US')} ج.م {m.is_negotiable ? '· قابل للتفاوض' : '· نهائي'}
            </span>
            <span className="flex items-center gap-1 text-slate-500 text-xs font-bold">
              <Heart className="w-3.5 h-3.5" /> {m.likes_count || 0}
            </span>
            {!!m.reports_count && (
              <span className="flex items-center gap-1 text-red-600 text-xs font-black">
                <Flag className="w-3.5 h-3.5" /> بلاغات: {m.reports_count}
              </span>
            )}
            {m.expires_at && (
              <span className="text-slate-400 text-xs font-bold">ينتهي عرضه: {relativeTimeAr(m.expires_at)}</span>
            )}
          </div>
          {m.description && <p className="text-[13px] text-slate-600 leading-relaxed mt-1 line-clamp-3">{m.description}</p>}
          {images.length > 1 && (
            <div className="flex gap-1.5 mt-2">
              {images.slice(1, 6).map((src, i) => (
                <img key={i} src={src} alt="" referrerPolicy="no-referrer" className="w-11 h-11 rounded-lg object-cover" />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="flex gap-2 mt-3 flex-wrap">
        {pending ? (
          <>
            <button
              type="button"
              onClick={onApprove}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-emerald-600 text-white text-sm font-black"
            >
              <CheckCircle2 className="w-4 h-4" />
              موافقة ونشر
            </button>
            <button
              type="button"
              onClick={onReject}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-red-200 text-red-600 text-sm font-black"
            >
              <X className="w-4 h-4" />
              رفض بسبب
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onHide}
            className="flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-slate-200 text-slate-700 text-sm font-black"
          >
            <EyeOff className="w-4 h-4" />
            إيقاف
          </button>
        )}
        <button
          type="button"
          onClick={onDelete}
          className="flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-red-200 text-red-600 text-sm font-black"
        >
          <Trash2 className="w-4 h-4" />
          حذف
        </button>
      </div>
    </div>
  );
};

const SupportThread: React.FC<{
  thread: MarketSupportThread;
  onNotify: (msg: string) => void;
  onClose: () => void;
}> = ({ thread, onNotify, onClose }) => {
  const customerId = thread.customer_id || thread.id;
  const [messages, setMessages] = useState<MarketMessage[]>(thread.messages || []);
  const [loading, setLoading] = useState(!thread.messages?.length);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (thread.messages?.length) return;
    marketApi
      .adminSupportMessages(customerId)
      .then(setMessages)
      .catch(() => {
        if (thread.last_message)
          setMessages([{ sender_role: 'customer', body: thread.last_message, created_at: thread.last_message_at }]);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length]);

  const doSend = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await marketApi.adminSendSupport(customerId, body);
      setText('');
      setMessages((prev) => [...prev, { sender_role: 'ahmed', sender_name: 'أحمد', body }]);
    } catch (e) {
      onNotify((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true">
      <div className="bg-[#fffbf7] w-full max-w-2xl h-[90vh] sm:h-[82vh] flex flex-col rounded-t-3xl sm:rounded-3xl overflow-hidden">
        <div className="bg-white border-b border-orange-100 px-4 py-3 flex items-center gap-3">
          <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-orange-50">
            <X className="w-5 h-5" />
          </button>
          <div>
            <div className="font-black text-slate-900">{thread.customer_name || 'عميل اطلبها'}</div>
            <div className="text-[11px] text-amber-700 font-bold">دعم سوق اطلبها — الرد باسم أحمد</div>
          </div>
        </div>
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <p className="text-center text-sm text-slate-500 py-10">جاري تحميل المحادثة...</p>
          ) : messages.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-10">مفيش رسائل لسه</p>
          ) : (
            messages.map((m, i) => {
              const fromCustomer = m.sender_role === 'customer';
              return (
                <div key={m.id || i} className={`flex ${fromCustomer ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[78%] px-4 py-2.5 rounded-3xl text-sm leading-relaxed ${
                      fromCustomer
                        ? 'bg-white border border-orange-100 text-slate-900'
                        : 'bg-gradient-to-l from-red-600 to-orange-500 text-white'
                    }`}
                  >
                    <div className={`text-[11px] font-black ${fromCustomer ? 'text-amber-700' : 'text-white/75'}`}>
                      {fromCustomer ? thread.customer_name || 'العميل' : m.sender_name || 'أحمد'}
                    </div>
                    <div className="whitespace-pre-line">{m.body}</div>
                    <div className={`text-[10px] mt-1 ${fromCustomer ? 'text-slate-400' : 'text-white/70'}`}>
                      {relativeTimeAr(m.created_at)}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="p-3 bg-white border-t border-orange-100 flex items-center gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void doSend();
            }}
            placeholder="اكتب رد أحمد..."
            className="flex-1 bg-[#fffbf7] border border-orange-100 rounded-full px-5 py-3 text-sm font-semibold outline-none focus:border-orange-300"
          />
          <button
            type="button"
            onClick={() => void doSend()}
            disabled={sending}
            className="p-3.5 rounded-full bg-gradient-to-l from-red-600 to-orange-500 text-white disabled:opacity-60"
            aria-label="إرسال"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};
