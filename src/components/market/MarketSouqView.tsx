import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Headphones,
  Heart,
  Hourglass,
  ImagePlus,
  LayoutGrid,
  ListTodo,
  MapPin,
  MessageCircle,
  MonitorSmartphone,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Sofa,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  MARKET_CATEGORIES,
  MARKET_CONDITIONS,
  conditionLabel,
  listingImages,
  marketApi,
  relativeTimeAr,
  type MarketChatThread,
  type MarketListing,
  type MarketMessage,
} from './marketApi.ts';

/**
 * سوق اطلبها على الموقع — نفس نظام التطبيق بالظبط والتصميم المعتمد بالصور:
 * المنشورات الأول، «إعلاناتي» فوق جنب العنوان، «انشر إعلانك» ثابت تحت،
 * محادثة + لايك + مشاركة، وتكبير صور. مفيش اتصال ولا واتساب ولا رقم.
 */

interface Props {
  onNotify: (msg: string) => void;
  /** يرجع true لو العميل ضيف ولازم يسجل دخول الأول */
  requireAccount: (actionAr: string) => boolean;
  defaultZoneName?: string;
  myName?: string;
}

type View = 'feed' | 'mine' | 'chats';

const GRADIENT = 'bg-gradient-to-l from-red-600 to-orange-500';
const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  الكل: <LayoutGrid className="w-4 h-4" />,
  موبايلات: <Smartphone className="w-4 h-4" />,
  أجهزة: <MonitorSmartphone className="w-4 h-4" />,
  أثاث: <Sofa className="w-4 h-4" />,
  أخرى: <MoreHorizontal className="w-4 h-4" />,
};

const priceText = (v: number) => Number(v || 0).toLocaleString('en-US');

export const MarketSouqView: React.FC<Props> = ({ onNotify, requireAccount, defaultZoneName, myName }) => {
  const [view, setView] = useState<View>('feed');
  const [listings, setListings] = useState<MarketListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('الكل');
  const [query, setQuery] = useState('');
  const [postOpen, setPostOpen] = useState(false);
  const [editing, setEditing] = useState<MarketListing | null>(null);
  const [chatTarget, setChatTarget] = useState<{ chatId: string; title: string; subtitle: string } | null>(null);
  const [supportOpen, setSupportOpen] = useState(false);
  const [viewer, setViewer] = useState<{ images: string[]; title: string; index?: number } | null>(null);
  const [detail, setDetail] = useState<MarketListing | null>(null);
  const [reportTarget, setReportTarget] = useState<MarketListing | null>(null);
  const debounceRef = useRef<number | undefined>(undefined);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setListings(await marketApi.list(query, category === 'الكل' ? '' : category));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const onSearchChange = (v: string) => {
    setQuery(v);
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setLoading(true);
      marketApi
        .list(v, category === 'الكل' ? '' : category)
        .then(setListings)
        .catch((e) => setError((e as Error).message))
        .finally(() => setLoading(false));
    }, 400);
  };

  // List carries one thumbnail; opening a listing fetches all its images.
  const openDetail = (m: MarketListing) => {
    setDetail(m);
    marketApi
      .detail(m.id)
      .then((full) => setDetail((d) => (d && d.id === m.id ? { ...m, ...full } : d)))
      .catch(() => undefined);
  };

  const toggleLike = async (m: MarketListing) => {
    if (requireAccount('لعمل لايك على إعلان')) return;
    const wasLiked = !!m.liked_by_me;
    const wasCount = m.likes_count || 0;
    setListings((prev) =>
      prev.map((x) =>
        x.id === m.id ? { ...x, liked_by_me: !wasLiked, likes_count: wasCount + (wasLiked ? -1 : 1) } : x
      )
    );
    setDetail((d) =>
      d && d.id === m.id ? { ...d, liked_by_me: !wasLiked, likes_count: wasCount + (wasLiked ? -1 : 1) } : d
    );
    try {
      const res = await marketApi.like(m.id);
      setListings((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, liked_by_me: res.liked, likes_count: res.likes_count } : x))
      );
      setDetail((d) => (d && d.id === m.id ? { ...d, liked_by_me: res.liked, likes_count: res.likes_count } : d));
    } catch (e) {
      setListings((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, liked_by_me: wasLiked, likes_count: wasCount } : x))
      );
      setDetail((d) => (d && d.id === m.id ? { ...d, liked_by_me: wasLiked, likes_count: wasCount } : d));
      onNotify((e as Error).message);
    }
  };

  const openChat = async (m: MarketListing) => {
    if (m.is_mine) {
      onNotify('ده إعلانك أنت — هتلاقيه في «إعلاناتي»');
      return;
    }
    if (requireAccount('لمحادثة البائع')) return;
    try {
      const res = await marketApi.openChat(m.id);
      setChatTarget({ chatId: res.chat_id, title: m.seller_name || 'البائع', subtitle: m.title });
    } catch (e) {
      onNotify((e as Error).message);
    }
  };

  const share = async (m: MarketListing) => {
    const text = `${m.title} — ${priceText(m.price)} ج.م${m.is_negotiable ? ' (قابل للتفاوض)' : ''}\n${m.zone_name || ''} · ${conditionLabel(m.condition)}\nشوفه على سوق اطلبها، والتواصل بالمحادثة جوه المنصة.`;
    try {
      if (navigator.share) await navigator.share({ title: 'سوق اطلبها', text });
      else {
        await navigator.clipboard.writeText(text);
        onNotify('تم نسخ تفاصيل الإعلان للمشاركة');
      }
    } catch {
      /* المستخدم لغى المشاركة */
    }
  };

  return (
    <div className="relative max-w-2xl w-full mx-auto pb-24">
      {/* العنوان + إعلاناتي */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black text-slate-900">سوق اطلبها</h2>
          <p className="text-xs text-slate-500 mt-1">بيع واشتري الحاجات المستعملة بسهولة وأمان</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            title="محادثاتي"
            onClick={() => {
              if (requireAccount('لعرض محادثاتك')) return;
              setView('chats');
            }}
            className="p-2.5 rounded-full bg-white border border-orange-100 text-red-600 hover:bg-orange-50"
          >
            <MessageCircle className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (requireAccount('لعرض إعلاناتك')) return;
              setView('mine');
            }}
            className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-white text-sm font-black shadow-sm ${GRADIENT}`}
          >
            <ListTodo className="w-4 h-4" />
            إعلاناتي
          </button>
        </div>
      </div>

      {view === 'feed' && (
        <>
          <div className="relative mt-4">
            <Search className="w-5 h-5 absolute top-1/2 -translate-y-1/2 start-4 text-orange-500" />
            <input
              value={query}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="دوّر على حاجة مستعملة..."
              className="w-full bg-white border border-orange-100 rounded-2xl py-3.5 ps-12 pe-4 text-sm font-semibold shadow-sm outline-none focus:border-orange-300"
            />
          </div>

          <div className="flex gap-2 mt-3 overflow-x-auto pb-1">
            {MARKET_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-extrabold whitespace-nowrap border ${
                  category === c
                    ? `text-white border-transparent ${GRADIENT}`
                    : 'bg-white text-slate-700 border-orange-100 hover:bg-orange-50'
                }`}
              >
                {CATEGORY_ICONS[c]}
                {c}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between mt-5 mb-3">
            <h3 className="text-lg font-black text-slate-900">أحدث الإعلانات</h3>
            <span className="text-xs text-slate-500 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              {listings.length} إعلان قريب منك
            </span>
          </div>

          {loading && listings.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-12">جاري تحميل إعلانات السوق...</p>
          ) : error ? (
            <div className="bg-white border border-orange-100 rounded-3xl p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">{error}</p>
              <button
                type="button"
                onClick={() => void loadFeed()}
                className="px-5 py-2 rounded-full border border-orange-200 text-orange-700 text-sm font-bold"
              >
                حاول تاني
              </button>
            </div>
          ) : listings.length === 0 ? (
            <div className="bg-white border border-orange-100 rounded-3xl p-10 text-center text-sm text-slate-500">
              مفيش إعلانات هنا لسه — كن أول من ينشر إعلانًا!
            </div>
          ) : (
            <div className="space-y-5">
              {listings.map((m) => (
                <ListingCard
                  key={m.id}
                  listing={m}
                  onLike={() => void toggleLike(m)}
                  onChat={() => void openChat(m)}
                  onShare={() => void share(m)}
                  onReport={() => {
                    if (requireAccount('للإبلاغ عن إعلان')) return;
                    setReportTarget(m);
                  }}
                  onOpen={() => openDetail(m)}
                />
              ))}
            </div>
          )}
        </>
      )}

      {view === 'mine' && (
        <MyListings
          onNotify={onNotify}
          onBack={() => setView('feed')}
          onEdit={(m) => {
            marketApi
              .detail(m.id)
              .then((full) => setEditing({ ...m, ...full }))
              .catch(() => setEditing(m));
            setPostOpen(true);
          }}
          onSupport={() => setSupportOpen(true)}
          onImages={(m) => openDetail(m)}
          reloadFeed={() => void loadFeed()}
        />
      )}

      {view === 'chats' && (
        <MyChats
          onNotify={onNotify}
          onBack={() => setView('feed')}
          onOpen={(c) =>
            setChatTarget({
              chatId: c.chat_id || c.id || '',
              title: c.other_name || 'مستخدم اطلبها',
              subtitle: c.listing_title || '',
            })
          }
        />
      )}

      {/* زر انشر إعلانك ثابت تحت */}
      <div className="fixed bottom-20 lg:bottom-6 inset-x-0 z-30 flex justify-center pointer-events-none px-4">
        <button
          type="button"
          onClick={() => {
            if (requireAccount('لنشر إعلان في سوق اطلبها')) return;
            setEditing(null);
            setPostOpen(true);
          }}
          className={`pointer-events-auto flex items-center gap-2 px-10 py-4 rounded-full text-white text-lg font-black shadow-xl shadow-orange-500/30 ${GRADIENT}`}
        >
          <Plus className="w-6 h-6" />
          انشر إعلانك
        </button>
      </div>

      {postOpen && (
        <PostForm
          editing={editing}
          defaultZoneName={defaultZoneName}
          onNotify={onNotify}
          onClose={() => setPostOpen(false)}
          onDone={() => {
            setPostOpen(false);
            setEditing(null);
            void loadFeed();
            if (view !== 'mine') setView('mine');
          }}
        />
      )}

      {chatTarget && (
        <ChatOverlay
          title={chatTarget.title}
          subtitle={chatTarget.subtitle}
          myName={myName}
          load={() => marketApi.chatMessages(chatTarget.chatId)}
          send={(body) => marketApi.sendChatMessage(chatTarget.chatId, body)}
          onNotify={onNotify}
          onClose={() => setChatTarget(null)}
          safetyNote="المحادثة جوه المنصة بس — ما تبعتش رقمك ولا تتواصل بره اطلبها حفاظًا على أمانك."
        />
      )}

      {supportOpen && (
        <ChatOverlay
          title="دعم سوق اطلبها"
          subtitle="أحمد — مسؤول سوق اطلبها"
          myName={myName}
          load={() => marketApi.supportMessages()}
          send={(body) => marketApi.sendSupportMessage(body)}
          onNotify={onNotify}
          onClose={() => setSupportOpen(false)}
          supportMode
        />
      )}

      {detail && (
        <ListingDetail
          listing={detail}
          onClose={() => setDetail(null)}
          onLike={() => void toggleLike(detail)}
          onChat={() => void openChat(detail)}
          onShare={() => void share(detail)}
          onReport={() => {
            if (requireAccount('للإبلاغ عن إعلان')) return;
            setReportTarget(detail);
          }}
          onZoom={(index) => setViewer({ images: listingImages(detail), title: detail.title, index })}
        />
      )}

      {viewer && viewer.images.length > 0 && (
        <ImageViewer images={viewer.images} title={viewer.title} initialIndex={viewer.index || 0} onClose={() => setViewer(null)} />
      )}

      {reportTarget && (
        <ReportSheet
          listing={reportTarget}
          onNotify={onNotify}
          onClose={() => setReportTarget(null)}
        />
      )}
    </div>
  );
};

const ListingCard: React.FC<{
  listing: MarketListing;
  onLike: () => void;
  onChat: () => void;
  onShare: () => void;
  onReport: () => void;
  onOpen: () => void;
}> = ({ listing: m, onLike, onChat, onShare, onReport, onOpen }) => {
  const images = listingImages(m);
  return (
    <article className="bg-white border border-orange-100 rounded-3xl overflow-hidden shadow-sm">
      <div className="relative">
        {images.length ? (
          <button type="button" onClick={onOpen} className="block w-full cursor-pointer" aria-label="فتح صفحة المنتج">
            <img src={images[0]} alt={m.title} referrerPolicy="no-referrer" className="w-full h-56 object-cover" />
          </button>
        ) : (
          <div className="w-full h-40 bg-orange-50 flex items-center justify-center text-orange-300">
            <ImagePlus className="w-10 h-10" />
          </div>
        )}
        <span className="absolute top-3 start-3 flex items-center gap-1 bg-white/95 text-teal-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
          <ShieldCheck className="w-3.5 h-3.5" />
          {conditionLabel(m.condition)}
        </span>
        <span className="absolute top-3 end-3 flex items-center gap-1 bg-white/95 text-slate-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
          <Clock className="w-3.5 h-3.5" />
          {relativeTimeAr(m.approved_at || m.created_at)}
        </span>
        {images.length > 1 && (
          <span className="absolute bottom-3 end-3 bg-white/95 text-slate-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
            {m.image_count ?? images.length} صور
          </span>
        )}
      </div>

      <div className="px-4 pt-3 pb-1 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button type="button" onClick={onOpen} className="text-start">
            <h4 className="text-base font-black text-slate-900">{m.title}</h4>
          </button>
          <p className="text-xs text-slate-500 flex items-center gap-1 mt-1">
            <MapPin className="w-3.5 h-3.5 text-slate-400" />
            {m.zone_name} · {m.category_ar}
          </p>
          {m.description && (
            <p className="text-[13px] text-slate-600 leading-relaxed mt-2 line-clamp-2">{m.description}</p>
          )}
        </div>
        <div className="text-end shrink-0">
          <div className="text-xl font-black text-orange-600 tabular-nums">{priceText(m.price)} ج.م</div>
          <div className={`text-[11px] font-bold ${m.is_negotiable ? 'text-teal-600' : 'text-slate-500'}`}>
            {m.is_negotiable ? 'قابل للتفاوض' : 'نهائي'}
          </div>
        </div>
      </div>

      <div className="mx-3 mb-3 mt-2 bg-rose-50 rounded-2xl px-2 py-1.5 flex items-center gap-1">
        <button
          type="button"
          onClick={onChat}
          className={`flex items-center gap-1.5 px-6 py-2.5 rounded-full text-white text-sm font-black ${GRADIENT}`}
        >
          <MessageCircle className="w-4 h-4" />
          محادثة
        </button>
        <div className="flex-1" />
        <button
          type="button"
          onClick={onLike}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-extrabold ${
            m.liked_by_me ? 'text-red-600' : 'text-slate-500'
          }`}
          aria-label="لايك"
        >
          <Heart className={`w-5 h-5 ${m.liked_by_me ? 'fill-red-600 text-red-600' : ''}`} />
          <span className="tabular-nums">{m.likes_count || 0}</span>
        </button>
        <button
          type="button"
          onClick={onShare}
          className="flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-extrabold text-rose-800"
        >
          <Share2 className="w-4.5 h-4.5" />
          مشاركة
        </button>
        <button
          type="button"
          onClick={onReport}
          title="بلاغ عن الإعلان"
          className="p-2 rounded-full text-slate-400 hover:text-red-600"
        >
          <Flag className="w-4.5 h-4.5" />
        </button>
      </div>
    </article>
  );
};

const STATUS_LABELS: Record<string, { text: string; cls: string }> = {
  pending: { text: 'بانتظار الموافقة', cls: 'text-amber-700' },
  approved: { text: 'منشور', cls: 'text-emerald-600' },
  rejected: { text: 'مرفوض', cls: 'text-red-600' },
  sold: { text: 'تم البيع', cls: 'text-slate-700' },
  expired: { text: 'انتهى', cls: 'text-slate-500' },
  hidden: { text: 'موقوف', cls: 'text-slate-500' },
};

const MyListings: React.FC<{
  onNotify: (msg: string) => void;
  onBack: () => void;
  onEdit: (m: MarketListing) => void;
  onSupport: () => void;
  onImages: (m: MarketListing) => void;
  reloadFeed: () => void;
}> = ({ onNotify, onBack, onEdit, onSupport, onImages, reloadFeed }) => {
  const [mine, setMine] = useState<MarketListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('الكل');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setMine(await marketApi.mine());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const matches = (m: MarketListing) => {
    if (filter === 'قيد المراجعة') return m.moderation_status === 'pending';
    if (filter === 'نشطة') return m.moderation_status === 'approved';
    if (filter === 'تم البيع') return m.moderation_status === 'sold';
    return true;
  };

  const act = async (fn: () => Promise<unknown>, doneMsg: string) => {
    try {
      await fn();
      onNotify(doneMsg);
      await load();
      reloadFeed();
    } catch (e) {
      onNotify((e as Error).message);
    }
  };

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-black text-slate-900">إعلاناتي</h3>
          <p className="text-xs text-slate-500 mt-0.5">إدارة إعلاناتك بسهولة</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="bg-orange-100 text-orange-800 text-xs font-extrabold px-3 py-1.5 rounded-full">
            {mine.length} إعلانات
          </span>
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 rounded-full bg-white border border-orange-100 text-sm font-bold text-slate-700"
          >
            السوق
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 mt-4">
        <div className="flex gap-2 overflow-x-auto pb-1 flex-1">
          {['الكل', 'قيد المراجعة', 'نشطة', 'تم البيع'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-4 py-2.5 rounded-full text-sm font-extrabold whitespace-nowrap border ${
                filter === f
                  ? `text-white border-transparent ${GRADIENT}`
                  : 'bg-white text-slate-700 border-orange-100'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        {/* رمز دعم صغير بس — يفتح محادثة دعم السوق مع أحمد */}
        <button
          type="button"
          title="دعم السوق"
          onClick={onSupport}
          className="p-2.5 rounded-full bg-white border border-orange-100 text-red-600 hover:bg-orange-50 shrink-0"
        >
          <Headphones className="w-5 h-5" />
        </button>
      </div>

      <div className="mt-4 space-y-5">
        {loading ? (
          <p className="text-center text-sm text-slate-500 py-12">جاري تحميل إعلاناتك...</p>
        ) : error ? (
          <div className="bg-white border border-orange-100 rounded-3xl p-8 text-center space-y-3">
            <p className="text-sm text-slate-600">{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="px-5 py-2 rounded-full border border-orange-200 text-orange-700 text-sm font-bold"
            >
              حاول تاني
            </button>
          </div>
        ) : mine.filter(matches).length === 0 ? (
          <div className="bg-white border border-orange-100 rounded-3xl p-10 text-center text-sm text-slate-500">
            مفيش إعلانات في القسم ده لسه
          </div>
        ) : (
          mine.filter(matches).map((m) => {
            const images = listingImages(m);
            const status = STATUS_LABELS[m.moderation_status || ''] || {
              text: m.moderation_status || '',
              cls: 'text-slate-500',
            };
            return (
              <article key={m.id} className="bg-white border border-orange-100 rounded-3xl overflow-hidden shadow-sm">
                <div className="relative">
                  {images.length ? (
                    <button type="button" onClick={() => onImages(m)} className="block w-full cursor-zoom-in">
                      <img src={images[0]} alt={m.title} referrerPolicy="no-referrer" className="w-full h-52 object-cover" />
                    </button>
                  ) : (
                    <div className="w-full h-36 bg-orange-50 flex items-center justify-center text-orange-300">
                      <ImagePlus className="w-10 h-10" />
                    </div>
                  )}
                  <span className={`absolute top-3 start-3 bg-white/95 text-[11px] font-black px-2.5 py-1 rounded-full ${status.cls}`}>
                    ● {status.text}
                  </span>
                  <span className="absolute top-3 end-3 flex items-center gap-1 bg-white/95 text-slate-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
                    <Clock className="w-3.5 h-3.5" />
                    {relativeTimeAr(m.created_at)}
                  </span>
                  {m.moderation_status === 'sold' && (
                    <div className="absolute inset-0 bg-black/35 flex flex-col items-center justify-center text-white gap-1">
                      <CheckCircle2 className="w-11 h-11" />
                      <span className="font-black">تم البيع — متوقف عن العرض في السوق</span>
                    </div>
                  )}
                </div>

                <div className="px-4 pt-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-base font-black text-slate-900">{m.title}</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      {m.zone_name} · {m.category_ar} · {conditionLabel(m.condition)}
                    </p>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-xl font-black text-orange-600 tabular-nums">{priceText(m.price)} ج.م</div>
                    <div className={`text-[11px] font-bold ${m.is_negotiable ? 'text-teal-600' : 'text-slate-500'}`}>
                      {m.is_negotiable ? 'قابل للتفاوض' : 'نهائي'}
                    </div>
                  </div>
                </div>

                {m.moderation_status === 'rejected' && m.rejection_reason && (
                  <div className="mx-4 mt-3 bg-rose-50 text-rose-800 text-[13px] rounded-2xl px-4 py-3">
                    سبب الرفض: {m.rejection_reason}
                  </div>
                )}
                {m.moderation_status === 'pending' && (
                  <div className="mx-4 mt-3 bg-amber-50 text-amber-800 text-[13px] rounded-2xl px-4 py-3 flex items-center gap-2">
                    <Hourglass className="w-4 h-4 shrink-0" />
                    إعلانك بانتظار موافقة إدارة السوق، وهيظهر للناس أول ما يتم اعتماده.
                  </div>
                )}

                <div className="px-3 py-3 flex gap-2">
                  {(m.moderation_status === 'approved' || m.moderation_status === 'pending') && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('تم البيع؟ هيتشال الإعلان من السوق فورًا.'))
                          void act(() => marketApi.markSold(m.id), 'مبروك! اتعلّم الإعلان إنه اتباع واتشال من السوق');
                      }}
                      className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-full text-white text-sm font-black ${GRADIENT}`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      تم البيع
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onEdit(m)}
                    className="flex-1 py-2.5 rounded-full border border-orange-200 text-orange-800 text-sm font-extrabold bg-white"
                  >
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('حذف الإعلان نهائيًا؟ مش هينفع ترجّعه.'))
                        void act(() => marketApi.remove(m.id), 'اتحذف الإعلان');
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-rose-50 text-red-600 text-sm font-extrabold"
                  >
                    <Trash2 className="w-4 h-4" />
                    حذف
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};

const MyChats: React.FC<{
  onNotify: (msg: string) => void;
  onBack: () => void;
  onOpen: (c: MarketChatThread) => void;
}> = ({ onNotify, onBack, onOpen }) => {
  const [chats, setChats] = useState<MarketChatThread[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    marketApi
      .chats()
      .then(setChats)
      .catch((e) => onNotify((e as Error).message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-black text-slate-900">محادثاتي</h3>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-full bg-white border border-orange-100 text-sm font-bold text-slate-700"
        >
          السوق
        </button>
      </div>
      <div className="mt-4 space-y-3">
        {loading ? (
          <p className="text-center text-sm text-slate-500 py-12">جاري تحميل محادثاتك...</p>
        ) : chats.length === 0 ? (
          <div className="bg-white border border-orange-100 rounded-3xl p-10 text-center text-sm text-slate-500">
            مفيش محادثات لسه — اضغط «محادثة» على أي إعلان عشان تكلم البائع جوه المنصة
          </div>
        ) : (
          chats.map((c) => (
            <button
              key={c.chat_id || c.id}
              type="button"
              onClick={() => onOpen(c)}
              className="w-full bg-white border border-orange-100 rounded-3xl p-4 flex items-center gap-3 text-start shadow-sm hover:bg-orange-50/50"
            >
              <span className={`w-11 h-11 rounded-full text-white font-black flex items-center justify-center shrink-0 ${GRADIENT}`}>
                {(c.other_name || 'ع').trim().charAt(0)}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block font-black text-slate-900">{c.other_name || 'مستخدم اطلبها'}</span>
                <span className="block text-xs text-slate-500 truncate">
                  {c.listing_title}
                  {c.last_message ? ` — ${c.last_message}` : ''}
                </span>
              </span>
              {!!c.unread && (
                <span className={`text-white text-xs font-black px-2 py-0.5 rounded-full ${GRADIENT}`}>{c.unread}</span>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
};

const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const maxW = 1200;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        } else resolve(raw);
      };
      img.onerror = () => resolve(raw);
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });

const PostForm: React.FC<{
  editing: MarketListing | null;
  defaultZoneName?: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
  onDone: () => void;
}> = ({ editing, defaultZoneName, onNotify, onClose, onDone }) => {
  const [images, setImages] = useState<string[]>(editing ? listingImages(editing) : []);
  const [title, setTitle] = useState(editing?.title || '');
  const [category, setCategory] = useState(
    editing && MARKET_CATEGORIES.includes(editing.category_ar) ? editing.category_ar : 'موبايلات'
  );
  const [price, setPrice] = useState(editing ? String(editing.price) : '');
  const [negotiable, setNegotiable] = useState(editing ? !!editing.is_negotiable : true);
  const [condition, setCondition] = useState<string>(editing?.condition || 'used');
  const [desc, setDesc] = useState(editing?.description || '');
  const [zone, setZone] = useState(editing?.zone_name || defaultZoneName || 'المنزلة');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const urls: string[] = [];
    for (const f of files.slice(0, 5 - images.length)) urls.push(await fileToDataUrl(f));
    setImages((prev) => [...prev, ...urls].slice(0, 5));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!images.length) return onNotify('ضيف صورة واحدة على الأقل للمنتج');
    if (!title.trim()) return onNotify('اكتب اسم السلعة');
    const priceNum = Number(price);
    if (!Number.isFinite(priceNum) || priceNum <= 0) return onNotify('اكتب السعر بالجنيه');
    if (!zone.trim()) return onNotify('اكتب المكان');
    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        description: desc.trim(),
        category_ar: category,
        condition,
        price: priceNum,
        zone_name: zone.trim(),
        is_negotiable: negotiable,
        images,
      };
      if (editing) await marketApi.update(editing.id, payload);
      else await marketApi.create(payload);
      setSent(true);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls =
    'w-full bg-white border border-orange-100 rounded-2xl px-4 py-3 text-sm font-semibold outline-none focus:border-orange-300';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="bg-[#fffbf7] w-full max-w-2xl max-h-[94vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl">
        {sent ? (
          <div className="p-10 text-center space-y-4">
            <Hourglass className="w-14 h-14 text-orange-500 mx-auto" />
            <h3 className="text-xl font-black text-slate-900">إعلانك بانتظار موافقة إدارة السوق</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              وصل إعلانك لإدارة سوق اطلبها، وهيظهر للناس في السوق أول ما تتم الموافقة عليه. تقدر تتابع حالته من
              «إعلاناتي».
            </p>
            <button
              type="button"
              onClick={onDone}
              className={`px-10 py-3.5 rounded-full text-white font-black ${GRADIENT}`}
            >
              تمام
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-black text-slate-900">
                  {editing ? 'تعديل إعلانك' : 'انشر إعلانك في سوق اطلبها'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">بيع الحاجات المستعملة بسهولة وأمان</p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-full bg-white border border-orange-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="font-black text-slate-900 text-sm">صور المنتج *</label>
                <span className="text-[11px] text-slate-500">أضف صور واضحة لمنتجك (حتى 5 صور) — {images.length}/5</span>
              </div>
              {images.length > 0 && (
                <div className="flex gap-2 mt-2 overflow-x-auto pb-1">
                  {images.map((src, i) => (
                    <div key={i} className="relative shrink-0">
                      <img src={src} alt="" className="w-24 h-24 object-cover rounded-2xl border border-orange-100" />
                      <button
                        type="button"
                        onClick={() => setImages((prev) => prev.filter((_, x) => x !== i))}
                        className="absolute top-1 end-1 p-1 rounded-full bg-black/55 text-white"
                        aria-label="حذف الصورة"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 mt-2">
                <label className={`flex items-center justify-center gap-2 py-3 rounded-full text-white text-sm font-black cursor-pointer ${GRADIENT}`}>
                  <Camera className="w-4 h-4" />
                  تصوير المنتج
                  <input type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
                </label>
                <label className="flex items-center justify-center gap-2 py-3 rounded-full bg-white border border-orange-200 text-rose-800 text-sm font-black cursor-pointer">
                  <ImagePlus className="w-4 h-4" />
                  من المعرض
                  <input type="file" accept="image/*" multiple onChange={pick} className="hidden" />
                </label>
              </div>
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">اسم السلعة *</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: موبايل سامسونج A14 - 128 جيجا"
                className={`${inputCls} mt-1.5`}
              />
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">القسم *</label>
              <div className="flex gap-2 mt-1.5 flex-wrap">
                {MARKET_CATEGORIES.slice(1).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-extrabold border ${
                      category === c
                        ? `text-white border-transparent ${GRADIENT}`
                        : 'bg-white text-slate-700 border-orange-100'
                    }`}
                  >
                    {CATEGORY_ICONS[c]}
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">السعر بالجنيه *</label>
              <div className="relative mt-1.5">
                <input
                  type="number"
                  min="1"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="350"
                  className={`${inputCls} tabular-nums`}
                />
                <span className="absolute top-1/2 -translate-y-1/2 end-4 text-sm font-bold text-slate-500">ج.م</span>
              </div>
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">نوع السعر</label>
              <div className="grid grid-cols-2 gap-2 mt-1.5">
                <button
                  type="button"
                  onClick={() => setNegotiable(true)}
                  className={`py-3 rounded-full text-sm font-black border ${
                    negotiable
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                      : 'bg-white border-orange-100 text-slate-600'
                  }`}
                >
                  {negotiable ? '✓ ' : ''}قابل للتفاوض
                </button>
                <button
                  type="button"
                  onClick={() => setNegotiable(false)}
                  className={`py-3 rounded-full text-sm font-black border ${
                    !negotiable
                      ? 'bg-slate-100 border-slate-500 text-slate-800'
                      : 'bg-white border-orange-100 text-slate-600'
                  }`}
                >
                  {!negotiable ? '✓ ' : ''}نهائي
                </button>
              </div>
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">حالة المنتج *</label>
              <div className="flex gap-2 mt-1.5 flex-wrap">
                {MARKET_CONDITIONS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setCondition(c.key)}
                    className={`px-4 py-2.5 rounded-full text-sm font-extrabold border ${
                      condition === c.key
                        ? 'bg-orange-50 border-orange-500 text-orange-700'
                        : 'bg-white border-orange-100 text-slate-600'
                    }`}
                  >
                    {condition === c.key ? '✓ ' : ''}
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">وصف المنتج وحالته</label>
              <textarea
                rows={4}
                maxLength={500}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="اكتب وصف تفصيلي للمنتج وحالته، وأي تفاصيل مهمة للمشتري..."
                className={`${inputCls} mt-1.5`}
              />
              <div className="text-[11px] text-slate-400 text-end tabular-nums">{desc.length} / 500</div>
            </div>

            <div>
              <label className="font-black text-slate-900 text-sm">المكان *</label>
              <input
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                placeholder="مثال: قرية العزيزية"
                className={`${inputCls} mt-1.5`}
              />
            </div>

            <div className="bg-emerald-50 text-emerald-800 text-[13px] leading-relaxed rounded-2xl px-4 py-3 flex gap-2">
              <MessageCircle className="w-5 h-5 shrink-0" />
              التواصل يتم عبر المحادثة داخل المنصة فقط، بدون الحاجة لرقم تليفون أو واتساب، حافظ على خصوصيتك وأمانك.
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={`w-full flex items-center justify-center gap-2 py-4 rounded-full text-white text-base font-black disabled:opacity-60 ${GRADIENT}`}
            >
              <Send className="w-5 h-5" />
              {submitting ? 'جاري الإرسال...' : editing ? 'حفظ التعديل وإرساله للمراجعة' : 'نشر الإعلان الآن'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

const ChatOverlay: React.FC<{
  title: string;
  subtitle?: string;
  myName?: string;
  load: () => Promise<MarketMessage[]>;
  send: (body: string) => Promise<unknown>;
  onNotify: (msg: string) => void;
  onClose: () => void;
  safetyNote?: string;
  supportMode?: boolean;
}> = ({ title, subtitle, myName, load, send, onNotify, onClose, safetyNote, supportMode }) => {
  const [messages, setMessages] = useState<MarketMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const refresh = useCallback(async (silent = false) => {
    try {
      const items = await loadRef.current();
      setMessages(items);
    } catch (e) {
      if (!silent) onNotify((e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => void refresh(true), 6000);
    return () => window.clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length]);

  const isMine = (m: MarketMessage) => {
    if (m.is_mine) return true;
    if (supportMode) return m.sender_role === 'customer';
    if (m.sender_role === 'me' || m.sender_role === 'customer') return true;
    return !!myName && m.sender_name === myName;
  };

  const doSend = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await send(body);
      setText('');
      await refresh(true);
    } catch (e) {
      onNotify((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true">
      <div className="bg-[#fffbf7] w-full max-w-2xl h-[92vh] sm:h-[85vh] flex flex-col rounded-t-3xl sm:rounded-3xl overflow-hidden">
        <div className="bg-white border-b border-orange-100 px-4 py-3 flex items-center gap-3">
          <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-orange-50">
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="font-black text-slate-900 truncate">{title}</div>
            {subtitle && <div className="text-[11px] text-slate-500 truncate">{subtitle}</div>}
          </div>
        </div>
        {safetyNote && (
          <div className="bg-emerald-50 text-emerald-800 text-[11px] px-4 py-2">{safetyNote}</div>
        )}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <p className="text-center text-sm text-slate-500 py-10">جاري تحميل المحادثة...</p>
          ) : messages.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-10 leading-relaxed">
              {supportMode
                ? 'أهلًا بيك في دعم سوق اطلبها، اكتبلنا أي مشكلة أو استفسار عن إعلانك وأحمد هيرد عليك هنا.'
                : 'ابدأ المحادثة واسأل البائع عن السلعة'}
            </p>
          ) : (
            messages.map((m, i) => {
              const mine = isMine(m);
              return (
                <div key={m.id || i} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
                  <div
                    className={`max-w-[78%] px-4 py-2.5 rounded-3xl text-sm leading-relaxed ${
                      mine ? `text-white ${GRADIENT}` : 'bg-white border border-orange-100 text-slate-900'
                    }`}
                  >
                    {!mine && supportMode && (
                      <div className="text-[11px] font-black text-red-600">{m.sender_name || 'أحمد'}</div>
                    )}
                    <div className="whitespace-pre-line">{m.body}</div>
                    <div className={`text-[10px] mt-1 ${mine ? 'text-white/70' : 'text-slate-400'}`}>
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
            placeholder={supportMode ? 'اكتب رسالتك لدعم السوق...' : 'اكتب رسالتك...'}
            className="flex-1 bg-[#fffbf7] border border-orange-100 rounded-full px-5 py-3 text-sm font-semibold outline-none focus:border-orange-300"
          />
          <button
            type="button"
            onClick={() => void doSend()}
            disabled={sending}
            className={`p-3.5 rounded-full text-white disabled:opacity-60 ${GRADIENT}`}
            aria-label="إرسال"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};

/**
 * صفحة المنتج لوحده — زي الصورة المعتمدة بالظبط:
 * صورة كبيرة بعدّاد وأسهم ونقط ومصغرات، تتقلب وتتكبر بصابعين،
 * عنوان وسعر وحالة ومكان ووصف، وشريط تحت: محادثة + مشاركة + لايك.
 * مفيش رقم ولا اتصال ولا واتساب.
 */
const ListingDetail: React.FC<{
  listing: MarketListing;
  onClose: () => void;
  onLike: () => void;
  onChat: () => void;
  onShare: () => void;
  onReport: () => void;
  onZoom: (index: number) => void;
}> = ({ listing: m, onClose, onLike, onChat, onShare, onReport, onZoom }) => {
  const images = listingImages(m);
  const [index, setIndex] = useState(0);
  const [scale, setScale] = useState(1);
  const touchRef = useRef<{ x: number; dist: number; moved: boolean } | null>(null);

  const go = (dir: number) => {
    if (!images.length) return;
    setScale(1);
    setIndex((i) => (i + dir + images.length) % images.length);
  };

  const specs: { label: string; value: string; icon: React.ReactNode }[] = [
    { label: 'البائع', value: m.seller_name || 'مستخدم اطلبها', icon: <User className="w-4 h-4" /> },
    { label: 'القسم', value: m.category_ar || 'أخرى', icon: <LayoutGrid className="w-4 h-4" /> },
    { label: 'الحالة', value: conditionLabel(m.condition), icon: <ShieldCheck className="w-4 h-4" /> },
    { label: 'المكان', value: m.zone_name || 'المنزلة', icon: <MapPin className="w-4 h-4" /> },
  ];

  return (
    <div className="fixed inset-0 z-40 bg-[#FFFBF7] overflow-y-auto" role="dialog" aria-modal="true" aria-label="صفحة المنتج">
      <div className="max-w-2xl mx-auto pb-28">
        {/* الصورة الكبيرة */}
        <div
          className="relative bg-orange-50 overflow-hidden touch-none select-none"
          onWheel={(e) => setScale((s) => Math.min(5, Math.max(1, s - Math.sign(e.deltaY) * 0.25)))}
          onDoubleClick={() => setScale((s) => (s > 1 ? 1 : 2.5))}
          onTouchStart={(e) => {
            if (e.touches.length === 2) {
              const [a, b] = [e.touches[0], e.touches[1]];
              touchRef.current = { x: 0, dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), moved: true };
            } else {
              touchRef.current = { x: e.touches[0].clientX, dist: 0, moved: false };
            }
          }}
          onTouchMove={(e) => {
            const t = touchRef.current;
            if (!t) return;
            if (e.touches.length === 2 && t.dist > 0) {
              const [a, b] = [e.touches[0], e.touches[1]];
              const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
              setScale((s) => Math.min(5, Math.max(1, s * (dist / t.dist))));
              touchRef.current = { x: 0, dist, moved: true };
            } else if (Math.abs(e.touches[0].clientX - t.x) > 12) {
              t.moved = true;
            }
          }}
          onTouchEnd={(e) => {
            const t = touchRef.current;
            touchRef.current = null;
            if (!t || scale > 1 || images.length < 2) return;
            const dx = e.changedTouches[0].clientX - t.x;
            if (Math.abs(dx) > 50) go(dx > 0 ? -1 : 1);
          }}
        >
          {images.length ? (
            <img
              src={images[index]}
              alt={m.title}
              referrerPolicy="no-referrer"
              draggable={false}
              onClick={() => {
                if (scale <= 1) onZoom(index);
              }}
              className="w-full h-[52vh] min-h-[320px] object-cover cursor-zoom-in transition-transform duration-150"
              style={{ transform: `scale(${scale})` }}
            />
          ) : (
            <div className="w-full h-[40vh] min-h-[260px] flex items-center justify-center text-orange-300">
              <ImagePlus className="w-14 h-14" />
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="رجوع للسوق"
            className="absolute top-4 start-4 p-2.5 rounded-full bg-black/55 text-white shadow"
          >
            <X className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={onShare}
            aria-label="مشاركة"
            className="absolute top-4 end-4 p-2.5 rounded-full bg-black/55 text-white shadow"
          >
            <Share2 className="w-6 h-6" />
          </button>
          {images.length > 0 && (
            <span className="absolute top-4 left-1/2 -translate-x-1/2 bg-black/60 text-white text-sm font-extrabold px-4 py-1.5 rounded-full tabular-nums">
              {index + 1} من {images.length}
            </span>
          )}
          <span className="absolute top-[4.5rem] end-4 flex items-center gap-1.5 bg-white/95 text-teal-700 text-xs font-extrabold px-3 py-1.5 rounded-full shadow">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            {conditionLabel(m.condition)}
          </span>

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label="الصورة اللي قبلها"
                className="absolute start-3 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/45 text-white"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={() => go(1)}
                aria-label="الصورة اللي بعدها"
                className="absolute end-3 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/45 text-white"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5">
                {images.map((_, i) => (
                  <span
                    key={i}
                    className={`rounded-full transition-all ${i === index ? 'w-7 h-2 bg-white' : 'w-2 h-2 bg-white/60'}`}
                  />
                ))}
              </div>
            </>
          )}
          <span className="absolute bottom-4 end-4 bg-black/55 text-white text-[11px] font-bold px-3 py-1.5 rounded-full">
            اسحب أو كبّر بصوابعك
          </span>
        </div>

        {/* المصغرات */}
        {images.length > 1 && (
          <div className="flex gap-2.5 px-4 pt-3 overflow-x-auto pb-1">
            {images.map((src, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setIndex(i);
                  setScale(1);
                }}
                className={`shrink-0 rounded-2xl overflow-hidden border-[3px] ${
                  i === index ? 'border-orange-500' : 'border-transparent'
                }`}
                aria-label={`صورة ${i + 1}`}
              >
                <img src={src} alt="" referrerPolicy="no-referrer" className="w-20 h-20 object-cover" />
              </button>
            ))}
          </div>
        )}

        {/* العنوان والسعر */}
        <div className="px-5 pt-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[22px] leading-snug font-black text-slate-900">{m.title}</h3>
            <button
              type="button"
              onClick={onLike}
              aria-label="لايك"
              className="shrink-0 p-2.5 rounded-full bg-white border border-orange-100 shadow-sm"
            >
              <Heart className={`w-5 h-5 ${m.liked_by_me ? 'fill-red-600 text-red-600' : 'text-slate-500'}`} />
            </button>
          </div>

          <div className="flex items-end justify-between gap-3 mt-2">
            <div>
              <div className="text-[28px] leading-none font-black text-orange-600 tabular-nums">
                {priceText(m.price)} ج.م
              </div>
              <div className={`text-xs font-extrabold mt-1.5 ${m.is_negotiable ? 'text-teal-600' : 'text-slate-500'}`}>
                {m.is_negotiable ? 'قابل للتفاوض' : 'نهائي'}
              </div>
            </div>
            <span className="flex items-center gap-1.5 bg-slate-100 text-slate-600 text-xs font-bold px-3 py-1.5 rounded-full">
              <Clock className="w-3.5 h-3.5" />
              {relativeTimeAr(m.approved_at || m.created_at)}
            </span>
          </div>

          <div className="flex flex-wrap gap-2 mt-4">
            <span className="flex items-center gap-1.5 bg-emerald-50 text-teal-700 text-xs font-extrabold px-3 py-2 rounded-xl">
              <ShieldCheck className="w-4 h-4" />
              {conditionLabel(m.condition)}
            </span>
            <span className="flex items-center gap-1.5 bg-orange-50 text-orange-700 text-xs font-extrabold px-3 py-2 rounded-xl">
              <MapPin className="w-4 h-4" />
              {m.zone_name || 'المنزلة'}
            </span>
            <span className="flex items-center gap-1.5 bg-slate-100 text-slate-700 text-xs font-extrabold px-3 py-2 rounded-xl">
              <LayoutGrid className="w-4 h-4" />
              {m.category_ar || 'أخرى'}
            </span>
          </div>

          <div className="border-t border-orange-100 mt-5 pt-4">
            <div className="flex items-center justify-between">
              <h4 className="text-lg font-black text-slate-900">وصف الإعلان</h4>
              <button
                type="button"
                onClick={onReport}
                title="بلاغ عن الإعلان"
                className="flex items-center gap-1 text-xs font-bold text-slate-400 hover:text-red-600 px-2 py-1.5 rounded-full"
              >
                <Flag className="w-4 h-4" />
                بلاغ
              </button>
            </div>
            <p className="text-[15px] text-slate-700 leading-loose mt-2 whitespace-pre-line">
              {m.description?.trim() || 'البائع ما كتبش وصف للإعلان ده.'}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5">
            {specs.map((s) => (
              <div key={s.label} className="bg-slate-100/80 rounded-2xl px-3.5 py-3">
                <div className="flex items-center gap-1.5 text-slate-600 text-xs font-extrabold">
                  {s.icon}
                  {s.label}
                </div>
                <div className="text-slate-800 text-sm font-bold mt-1.5 truncate">{s.value}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* شريط تحت: محادثة + مشاركة + لايك */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-orange-100">
        <div className="max-w-2xl mx-auto flex items-stretch gap-2.5 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onChat}
            className={`flex-1 flex items-center justify-center gap-2 rounded-2xl text-white text-lg font-black py-3.5 shadow-lg shadow-orange-500/25 ${GRADIENT}`}
          >
            <MessageCircle className="w-6 h-6" />
            محادثة
          </button>
          <button
            type="button"
            onClick={onShare}
            className="flex flex-col items-center justify-center gap-0.5 px-5 rounded-2xl bg-white border border-orange-200 text-rose-800 text-xs font-extrabold"
          >
            <Share2 className="w-5 h-5" />
            مشاركة
          </button>
          <button
            type="button"
            onClick={onLike}
            aria-label="لايك"
            className={`flex flex-col items-center justify-center gap-0.5 px-5 rounded-2xl bg-white border text-xs font-extrabold tabular-nums ${
              m.liked_by_me ? 'border-red-200 text-red-600' : 'border-orange-200 text-slate-600'
            }`}
          >
            <Heart className={`w-5 h-5 ${m.liked_by_me ? 'fill-red-600 text-red-600' : ''}`} />
            {m.likes_count || 0}
          </button>
        </div>
      </div>
    </div>
  );
};

const ImageViewer: React.FC<{ images: string[]; title: string; initialIndex?: number; onClose: () => void }> = ({
  images,
  title,
  initialIndex = 0,
  onClose,
}) => {
  const [index, setIndex] = useState(initialIndex);
  const [scale, setScale] = useState(1);
  const touchRef = useRef<{ x: number; dist: number } | null>(null);

  const go = (dir: number) => {
    setScale(1);
    setIndex((i) => (i + dir + images.length) % images.length);
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black flex flex-col" role="dialog" aria-modal="true">
      <div className="flex items-center justify-between px-3 py-3">
        <button type="button" onClick={onClose} className="p-2 rounded-full bg-white/15 text-white" aria-label="إغلاق">
          <X className="w-6 h-6" />
        </button>
        <span className="bg-white/15 text-white text-sm font-extrabold px-4 py-1.5 rounded-full tabular-nums">
          {index + 1} من {images.length}
        </span>
        <span className="w-10" />
      </div>

      <div
        className="flex-1 relative overflow-hidden flex items-center justify-center touch-none select-none"
        onWheel={(e) => setScale((s) => Math.min(5, Math.max(1, s - Math.sign(e.deltaY) * 0.25)))}
        onDoubleClick={() => setScale((s) => (s > 1 ? 1 : 2.5))}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const [a, b] = [e.touches[0], e.touches[1]];
            touchRef.current = { x: 0, dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
          } else {
            touchRef.current = { x: e.touches[0].clientX, dist: 0 };
          }
        }}
        onTouchMove={(e) => {
          const t = touchRef.current;
          if (!t) return;
          if (e.touches.length === 2 && t.dist > 0) {
            const [a, b] = [e.touches[0], e.touches[1]];
            const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
            setScale((s) => Math.min(5, Math.max(1, s * (dist / t.dist))));
            touchRef.current = { x: 0, dist };
          }
        }}
        onTouchEnd={(e) => {
          const t = touchRef.current;
          touchRef.current = null;
          if (!t || scale > 1 || images.length < 2) return;
          const dx = e.changedTouches[0].clientX - t.x;
          if (Math.abs(dx) > 50) go(dx > 0 ? -1 : 1);
        }}
      >
        <img
          src={images[index]}
          alt={title}
          referrerPolicy="no-referrer"
          draggable={false}
          className="max-w-full max-h-full object-contain transition-transform duration-150"
          style={{ transform: `scale(${scale})` }}
        />
        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(-1)}
              className="absolute start-3 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/45 text-white"
              aria-label="الصورة اللي قبلها"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              className="absolute end-3 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/45 text-white"
              aria-label="الصورة اللي بعدها"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          </>
        )}
      </div>

      {title && <div className="text-white text-center font-black px-4 pt-2">{title}</div>}
      <div className="text-white/50 text-center text-[11px] pb-1">اسحب للتقليب وكبّر بصابعين</div>
      {images.length > 1 && (
        <div className="flex gap-2 justify-center px-4 pb-4 pt-1 overflow-x-auto">
          {images.map((src, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setIndex(i);
                setScale(1);
              }}
              className={`shrink-0 rounded-xl overflow-hidden border-[3px] ${
                i === index ? 'border-orange-500' : 'border-transparent'
              }`}
            >
              <img src={src} alt="" referrerPolicy="no-referrer" className="w-14 h-14 object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const ReportSheet: React.FC<{
  listing: MarketListing;
  onNotify: (msg: string) => void;
  onClose: () => void;
}> = ({ listing, onNotify, onClose }) => {
  const reasons = [
    'إعلان نصب أو احتيال',
    'بيطلب التواصل بره المنصة',
    'صور أو وصف مضلل',
    'سلعة ممنوعة',
    'سبب تاني',
  ];
  const [busy, setBusy] = useState(false);
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true">
      <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-black text-slate-900">بلاغ عن الإعلان</h3>
          <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-orange-50">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-xs text-slate-500 mt-1">«{listing.title}» — اختار سبب البلاغ وهيوصل لإدارة السوق.</p>
        <div className="mt-3 space-y-1">
          {reasons.map((r) => (
            <button
              key={r}
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await marketApi.report(listing.id, r);
                  onNotify('وصل بلاغك لإدارة السوق، شكرًا ليك');
                  onClose();
                } catch (e) {
                  onNotify((e as Error).message);
                  setBusy(false);
                }
              }}
              className="w-full text-start px-4 py-3 rounded-2xl hover:bg-rose-50 text-sm font-bold text-slate-800 disabled:opacity-60"
            >
              {r}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
