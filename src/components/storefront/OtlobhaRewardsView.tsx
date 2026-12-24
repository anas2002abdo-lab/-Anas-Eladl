import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Gift,
  KeyRound,
  Lock,
  Sparkles,
  Store,
  Tag,
  Ticket,
  Truck,
  Volume2,
  VolumeX,
  AlertCircle,
  ShoppingBag,
  History,
  Crown,
} from 'lucide-react';
import { api } from '../../lib/api';
import { RadarChallengeCard } from './RadarChallengeCard';
import { ScratchCouponCard } from './ScratchCouponCard';

interface OtlobhaRewardsViewProps {
  isLoggedIn: boolean;
  onRequireLogin: () => void;
  onBack: () => void;
  onUseRewardNow: (reward: any) => void;
  onNotify?: (msg: string) => void;
  onConfigChanged?: () => void;
  initialTab?: 'chests' | 'scratch' | 'my_rewards' | 'history';
}

type StagePhase = 'smoke_intro' | 'ready' | 'opening' | 'revealed';

function formatExpiry(iso?: string | null): string {
  if (!iso) return 'بدون تاريخ انتهاء محدد';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'سارية';
  return d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' });
}

function getRewardBadgeValue(reward: any): string {
  if (!reward) return '';
  const vt = String(reward.value_type || '');
  const rt = String(reward.reward_type || '');
  const val = Number(reward.discount_value || 0);
  if (vt === 'free_delivery' || rt === 'free_delivery') return 'توصيل مجاني 100%';
  if (vt === 'percent') return `خصم ${val}%`;
  if (vt === 'fixed' && val > 0) return `خصم ${val} ج.م`;
  if (vt === 'free_product' || rt === 'free_product' || rt === 'bogo') return 'منتج مجاني بسعر 0 ج.م';
  if (vt === 'gift' || rt === 'free_merchant_gift' || rt === 'threshold_gift') {
    return reward.gift_item_name_ar ? `هدية: ${reward.gift_item_name_ar}` : 'هدية مجانية';
  }
  if (vt === 'upgrade' || rt === 'free_upgrade') {
    return reward.upgrade_label_ar ? `ترقية: ${reward.upgrade_label_ar}` : 'ترقية مجانية';
  }
  return 'مكافأة حصرية';
}

function playCelebrationChime(enabled: boolean) {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 3 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.09);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.11, ctx.currentTime + idx * 0.09 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + idx * 0.09 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.09);
      osc.stop(ctx.currentTime + idx * 0.09 + 0.48);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1100);
  } catch {
    // Browser autoplay policy blocked audio silently
  }
}

export const OtlobhaRewardsView: React.FC<OtlobhaRewardsViewProps> = ({
  isLoggedIn,
  onRequireLogin,
  onBack,
  onUseRewardNow,
  onNotify,
  onConfigChanged,
  initialTab = 'chests',
}) => {
  const [loading, setLoading] = useState(true);
  const [disabled, setDisabled] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [data, setData] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<'chests' | 'scratch' | 'my_rewards' | 'history'>(initialTab);
  const [selectedBoxId, setSelectedBoxId] = useState<string>('');
  const [stagePhase, setStagePhase] = useState<StagePhase>('smoke_intro');
  const [revealedOpening, setRevealedOpening] = useState<{
    opening_id: string;
    box_name_ar?: string;
    reward: any;
  } | null>(null);
  const [isOpeningApi, setIsOpeningApi] = useState(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const [myRewardsFilter, setMyRewardsFilter] = useState<'available' | 'past'>('available');

  // Stable idempotency key per box attempt so rapid double-taps NEVER re-roll or double-deduct
  const openIdemKeyRef = useRef<string>('');

  const loadRewards = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getMyRewards();
      setData(res);
      setDisabled(false);

      if (res.pending_reveal) {
        // Server already recorded an unacknowledged opening — show exact saved prize without re-rolling!
        setRevealedOpening({
          opening_id: String(res.pending_reveal.opening_id || ''),
          box_name_ar: String(res.pending_reveal.box_name_ar || ''),
          reward: res.pending_reveal,
        });
        setStagePhase('revealed');
      } else {
        setRevealedOpening(null);
        const boxes = Array.isArray(res.boxes) ? res.boxes : [];
        if (boxes.length > 0) {
          const readyBox = boxes.find((b: any) => b.can_open);
          const pick = readyBox || boxes[0];
          setSelectedBoxId((prev) => (prev && boxes.some((b: any) => b.id === prev) ? prev : pick.id));
        }
        // Trigger smooth cinematic smoke entrance when opening the page
        setStagePhase('smoke_intro');
        window.setTimeout(() => {
          setStagePhase((cur) => (cur === 'smoke_intro' ? 'ready' : cur));
        }, 780);
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('متوقف') || msg.includes('403')) {
        setDisabled(true);
      } else {
        setErrorMsg(msg || 'تعذر تحميل بيانات المكافآت حاليًا');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRewards();
  }, [isLoggedIn]);

  const settings = data?.settings || {};
  const animationsEnabled = settings.animations_enabled !== false;
  const soundEnabled = settings.sound_effects_enabled !== false && !soundMuted;
  const primaryColor = settings.primary_color || '#A92224';
  const accentColor = settings.accent_color || '#D97706';

  const account = data?.account || {
    available_keys: 0,
    total_keys_earned: 0,
    keys_spent: 0,
    current_streak_orders: 0,
  };
  const boxes: any[] = Array.isArray(data?.boxes) ? data.boxes : [];
  const selectedBox = useMemo(
    () => boxes.find((b) => b.id === selectedBoxId) || boxes[0] || null,
    [boxes, selectedBoxId]
  );

  const myRewards: any[] = Array.isArray(data?.my_rewards) ? data.my_rewards : [];
  const availableRewards = useMemo(
    () => myRewards.filter((r) => r.status === 'available' && r.approval_status === 'approved'),
    [myRewards]
  );
  const pastRewards = useMemo(
    () => myRewards.filter((r) => !(r.status === 'available' && r.approval_status === 'approved')),
    [myRewards]
  );

  const requiredKeys = Math.max(1, Number(selectedBox?.required_keys || 3));
  const currentKeys = Math.max(0, Number(account.available_keys || 0));
  const remainingKeys = Math.max(0, requiredKeys - currentKeys);
  const progressPct = Math.min(100, Math.round((currentKeys / requiredKeys) * 100));
  const canOpenSelected = Boolean(isLoggedIn && selectedBox?.can_open && !revealedOpening);

  const handleSelectBox = (boxId: string) => {
    if (stagePhase === 'opening') return;
    setSelectedBoxId(boxId);
    openIdemKeyRef.current = '';
    if (!revealedOpening) {
      setStagePhase('smoke_intro');
      window.setTimeout(() => {
        setStagePhase((cur) => (cur === 'smoke_intro' ? 'ready' : cur));
      }, 520);
    }
  };

  const handleOpenChest = async () => {
    if (!isLoggedIn) {
      onRequireLogin();
      return;
    }
    if (!selectedBox || isOpeningApi || !selectedBox.can_open) return;

    setIsOpeningApi(true);
    setStagePhase('opening');
    setErrorMsg('');

    if (!openIdemKeyRef.current) {
      openIdemKeyRef.current = `rwbox_${selectedBox.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }

    try {
      // Execute atomic server-side roll while chest opening choreography runs
      const [res] = await Promise.all([
        api.openRewardBox(selectedBox.id, openIdemKeyRef.current),
        new Promise((resolve) => setTimeout(resolve, animationsEnabled ? 1350 : 250)),
      ]);

      playCelebrationChime(soundEnabled);
      setRevealedOpening({
        opening_id: res.opening_id,
        box_name_ar: res.box_name_ar || selectedBox.name_ar,
        reward: res.reward,
      });
      setStagePhase('revealed');
      setData((prev: any) =>
        prev
          ? {
              ...prev,
              account: {
                ...(prev.account || {}),
                available_keys: res.available_keys,
              },
            }
          : prev
      );
      onConfigChanged?.();
    } catch (err: any) {
      setStagePhase('ready');
      openIdemKeyRef.current = '';
      const msg = String(err?.message || 'تعذر فتح الصندوق');
      setErrorMsg(msg);
      onNotify?.(msg);
    } finally {
      setIsOpeningApi(false);
    }
  };

  const handleClaimReward = async (useImmediately: boolean) => {
    const opening = revealedOpening;
    if (!opening) return;
    try {
      if (opening.opening_id) {
        await api.acknowledgeRewardOpening(opening.opening_id);
      }
    } catch {
      // Safe fallback
    }
    openIdemKeyRef.current = '';
    const claimedReward = opening.reward;
    setRevealedOpening(null);
    onConfigChanged?.();

    if (useImmediately && claimedReward) {
      onUseRewardNow(claimedReward);
      return;
    }

    await loadRewards();
    setActiveTab('my_rewards');
    onNotify?.('تم حفظ الجائزة في قسم «مكافآتي» بنجاح');
  };

  if (loading) {
    return (
      <div className="min-h-[75vh] bg-[#160507] text-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-2xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center animate-pulse mb-4">
          <Gift className="w-8 h-8 text-amber-300" />
        </div>
        <p className="font-bold text-base">جارٍ تجهيز صناديق افتحها من اطلبها...</p>
      </div>
    );
  }

  if (disabled) {
    return (
      <div className="min-h-[60vh] bg-[#F6F7F9] p-3"><RadarChallengeCard /><div className="flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-2xl bg-slate-200 flex items-center justify-center mb-4">
          <Lock className="w-7 h-7 text-slate-500" />
        </div>
        <h3 className="text-lg font-extrabold text-slate-900 mb-1">قسم المكافآت غير متاح حاليًا</h3>
        <p className="text-sm text-slate-500 mb-5">يمكنك العودة للتسوق والاستفادة من عروض المتاجر المتاحة.</p>
        <button
          onClick={onBack}
          className="px-5 py-2.5 rounded-xl bg-[#A92224] text-white font-bold text-sm"
        >
          العودة للرئيسية
        </button>
      </div></div>
    );
  }

  const goldParticles = [
    { left: '14%', delay: '0s', dur: '3.4s', size: 6 },
    { left: '26%', delay: '0.6s', dur: '4.1s', size: 4 },
    { left: '38%', delay: '1.1s', dur: '3.2s', size: 7 },
    { left: '50%', delay: '0.3s', dur: '3.8s', size: 5 },
    { left: '63%', delay: '0.9s', dur: '3.5s', size: 6 },
    { left: '75%', delay: '0.2s', dur: '4.3s', size: 4 },
    { left: '84%', delay: '1.4s', dur: '3.6s', size: 6 },
  ];

  return (
    <div dir="rtl" className="min-h-full bg-[#F6F7F9] pb-24">
      <style>{`
        @keyframes rwSmokeDriftA {
          0% { transform: translate(-50%, 8px) scale(0.86); opacity: 0.28; }
          50% { transform: translate(-44%, -16px) scale(1.14); opacity: 0.68; }
          100% { transform: translate(-54%, -32px) scale(1.28); opacity: 0.12; }
        }
        @keyframes rwSmokeDriftB {
          0% { transform: translate(-50%, 14px) scale(0.92); opacity: 0.22; }
          50% { transform: translate(-56%, -12px) scale(1.18); opacity: 0.56; }
          100% { transform: translate(-46%, -36px) scale(1.32); opacity: 0.08; }
        }
        @keyframes rwFloatGold {
          0% { transform: translateY(24px) scale(0.5); opacity: 0; }
          30% { opacity: 0.95; }
          100% { transform: translateY(-110px) scale(1.15); opacity: 0; }
        }
        @keyframes rwChestEmerge {
          0% { transform: translateY(28px) scale(0.76); opacity: 0; filter: blur(6px); }
          100% { transform: translateY(0px) scale(1); opacity: 1; filter: blur(0px); }
        }
        @keyframes rwChestHover {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-7px); }
        }
        @keyframes rwChestShake {
          0%, 100% { transform: rotate(0deg) scale(1.03); }
          15% { transform: rotate(-4deg) scale(1.06); }
          30% { transform: rotate(4deg) scale(1.08); }
          45% { transform: rotate(-5deg) scale(1.1); }
          60% { transform: rotate(5deg) scale(1.12); }
          75% { transform: rotate(-2deg) scale(1.14); }
        }
        @keyframes rwBurstFlash {
          0% { transform: scale(0.25); opacity: 0; }
          40% { transform: scale(1.35); opacity: 0.95; }
          100% { transform: scale(1.9); opacity: 0; }
        }
        @keyframes rwPrizePop {
          0% { transform: translateY(24px) scale(0.84); opacity: 0; }
          65% { transform: translateY(-4px) scale(1.03); opacity: 1; }
          100% { transform: translateY(0) scale(1); opacity: 1; }
        }
        .rw-smoke-a { animation: rwSmokeDriftA 4.6s ease-in-out infinite; }
        .rw-smoke-b { animation: rwSmokeDriftB 5.4s ease-in-out infinite; }
        .rw-gold-dot { animation: rwFloatGold var(--dur, 3.5s) ease-out infinite; }
        .rw-chest-emerge { animation: rwChestEmerge 0.85s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .rw-chest-hover { animation: rwChestHover 3.2s ease-in-out infinite; }
        .rw-chest-shake { animation: rwChestShake 0.65s ease-in-out infinite; }
        .rw-burst { animation: rwBurstFlash 1.1s ease-out forwards; }
        .rw-prize-pop { animation: rwPrizePop 0.65s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        @media (prefers-reduced-motion: reduce) {
          .rw-smoke-a, .rw-smoke-b, .rw-gold-dot, .rw-chest-emerge, .rw-chest-hover, .rw-chest-shake, .rw-burst, .rw-prize-pop {
            animation: none !important;
          }
        }
      `}</style>

      {/* Top Theatrical Header */}
      <div
        className="sticky top-0 z-20 px-4 py-3 flex items-center justify-between text-white border-b border-amber-400/15"
        style={{ background: `linear-gradient(135deg, #21070A 0%, ${primaryColor} 100%)` }}
      >
        <div className="flex items-center gap-2.5">
          <button
            onClick={onBack}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition"
            aria-label="رجوع"
          >
            <ArrowRight className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-base font-black leading-tight flex items-center gap-1.5">
              <Crown className="w-4 h-4 text-amber-300" />
              <span>{settings.system_name_ar || 'افتحها من اطلبها'}</span>
            </h1>
            <p className="text-[11px] text-amber-100/85">اجمع المفاتيح من طلباتك وافتح جوائزك</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setSoundMuted((v) => !v)}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center"
            title={soundMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
          >
            {soundMuted ? <VolumeX className="w-4 h-4 text-amber-200" /> : <Volume2 className="w-4 h-4 text-amber-300" />}
          </button>
          <div className="flex items-center gap-1.5 bg-black/30 border border-amber-400/35 px-2.5 py-1.5 rounded-xl">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <span className="font-black text-sm text-amber-300">{currentKeys}</span>
          </div>
        </div>
      </div>

      <RadarChallengeCard onAnswered={() => void loadRewards()} />

      {/* Navigation Tabs */}
      <div className="bg-white border-b border-slate-200 px-3 py-2 flex gap-2 sticky top-[61px] z-10">
        <button
          onClick={() => setActiveTab('chests')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            activeTab === 'chests'
              ? 'bg-[#A92224] text-white shadow-sm'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <Gift className="w-4 h-4" />
          <span>الصناديق</span>
        </button>
        <button
          onClick={() => setActiveTab('scratch')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            activeTab === 'scratch'
              ? 'bg-[#A92224] text-white shadow-sm'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <Ticket className="w-4 h-4" />
          <span>كوبون الخدش</span>
        </button>
        <button
          onClick={() => setActiveTab('my_rewards')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition relative ${
            activeTab === 'my_rewards'
              ? 'bg-[#A92224] text-white shadow-sm'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <Ticket className="w-4 h-4" />
          <span>مكافآتي</span>
          {availableRewards.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === 'my_rewards' ? 'bg-amber-400 text-[#21070A]' : 'bg-[#A92224] text-white'
              }`}
            >
              {availableRewards.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
            activeTab === 'history'
              ? 'bg-[#A92224] text-white shadow-sm'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <History className="w-4 h-4" />
          <span>المفاتيح</span>
        </button>
      </div>

      {errorMsg && (
        <div className="mx-3 mt-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!isLoggedIn && (
        <div className="mx-3 mt-3 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black text-amber-950">سجّل دخولك لجمع المفاتيح وفتح الصناديق</p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              تحصل تلقائيًا على {settings.keys_per_completed_order || 1} مفتاح مع كل طلب مكتمل.
            </p>
          </div>
          <button
            onClick={onRequireLogin}
            className="shrink-0 px-3.5 py-2 rounded-xl bg-[#A92224] text-white text-xs font-extrabold"
          >
            تسجيل الدخول
          </button>
        </div>
      )}

      {/* TAB 1: CINEMATIC CHEST STAGE */}
      {activeTab === 'chests' && (
        <div className="p-3 space-y-4">
          {/* Cinematic Stage Canvas */}
          <div
            className="relative overflow-hidden rounded-3xl border border-amber-400/25 text-white shadow-lg"
            style={{
              background:
                'radial-gradient(circle at 50% 38%, rgba(217, 119, 6, 0.28) 0%, rgba(169, 34, 36, 0.34) 36%, #180507 78%, #0E0203 100%)',
              minHeight: 390,
            }}
          >
            {/* Volumetric Smoke / Mist Clouds in Center */}
            {animationsEnabled && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                <div
                  className="rw-smoke-a absolute left-1/2 top-[48%] w-72 h-44 rounded-full blur-3xl"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(255,244,214,0.28) 0%, rgba(245,158,11,0.16) 45%, transparent 75%)',
                  }}
                />
                <div
                  className="rw-smoke-b absolute left-1/2 top-[52%] w-80 h-48 rounded-full blur-3xl"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(255,255,255,0.18) 0%, rgba(169,34,36,0.22) 50%, transparent 75%)',
                  }}
                />
                {/* Golden Floating Sparkles */}
                {goldParticles.map((p, i) => (
                  <span
                    key={i}
                    className="rw-gold-dot absolute bottom-14 rounded-full bg-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.95)]"
                    style={
                      {
                        left: p.left,
                        width: p.size,
                        height: p.size,
                        animationDelay: p.delay,
                        '--dur': p.dur,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>
            )}

            {/* Golden Flash Burst on Opening */}
            {stagePhase === 'opening' && animationsEnabled && (
              <div
                className="rw-burst pointer-events-none absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 w-56 h-56 rounded-full"
                style={{
                  background:
                    'radial-gradient(circle, rgba(255,251,235,0.95) 0%, rgba(251,191,36,0.7) 40%, transparent 75%)',
                }}
              />
            )}

            {/* Stage Content */}
            <div className="relative z-10 p-5 flex flex-col items-center text-center">
              {/* Alert Banner when Ready to Open */}
              {!revealedOpening && canOpenSelected && (
                <div className="mb-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400/20 border border-amber-300/50 text-amber-200 text-xs font-extrabold">
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  <span>جمعت المفاتيح المطلوبة! صندوقك جاهز للفتح الآن</span>
                </div>
              )}

              {/* REVEALED PRIZE CELEBRATION VIEW (Persisted on server — never re-rolls!) */}
              {stagePhase === 'revealed' && revealedOpening ? (
                <div className="rw-prize-pop w-full max-w-sm py-2">
                  <div className="mx-auto w-20 h-20 rounded-3xl bg-gradient-to-br from-amber-300 via-amber-500 to-amber-700 p-[2px] shadow-[0_0_40px_rgba(245,158,11,0.55)] mb-4">
                    <div className="w-full h-full rounded-[22px] bg-[#24080B] flex items-center justify-center">
                      {revealedOpening.reward?.reward_image_url ? (
                        <img
                          src={revealedOpening.reward.reward_image_url}
                          alt={revealedOpening.reward.reward_name_ar}
                          className="w-14 h-14 rounded-xl object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <Award className="w-10 h-10 text-amber-300" />
                      )}
                    </div>
                  </div>

                  <p className="text-xs font-extrabold text-amber-300 tracking-wide mb-1">
                    🎉 مبروك! تم حفظ جائزتك في حسابك
                  </p>
                  <h2 className="text-xl font-black text-white leading-snug">
                    {revealedOpening.reward?.reward_name_ar || 'مكافأة اطلبها'}
                  </h2>

                  <div className="mt-2.5 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-amber-400 text-[#1F0709] text-xs font-black shadow-md">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{getRewardBadgeValue(revealedOpening.reward)}</span>
                  </div>

                  {revealedOpening.reward?.reward_description_ar && (
                    <p className="mt-3 text-xs text-amber-100/90 leading-relaxed">
                      {revealedOpening.reward.reward_description_ar}
                    </p>
                  )}

                  {/* Conditions Box */}
                  <div className="mt-4 p-3 rounded-2xl bg-black/35 border border-white/10 text-right space-y-1.5 text-[11px] text-amber-100/85">
                    {Number(revealedOpening.reward?.min_order_amount || 0) > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-white/60">الحد الأدنى للطلب</span>
                        <span className="font-bold text-amber-300">
                          {Number(revealedOpening.reward.min_order_amount)} ج.م
                        </span>
                      </div>
                    )}
                    {revealedOpening.reward?.merchant_name_ar && (
                      <div className="flex items-center justify-between">
                        <span className="text-white/60">صالحة لدى</span>
                        <span className="font-bold text-white">{revealedOpening.reward.merchant_name_ar}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-white/60">صلاحية الاستخدام</span>
                      <span className="font-bold text-white">
                        حتى {formatExpiry(revealedOpening.reward?.expires_at)}
                      </span>
                    </div>
                    {revealedOpening.reward?.terms_ar && (
                      <p className="pt-1.5 border-t border-white/10 text-[11px] text-amber-200/80">
                        الشروط: {revealedOpening.reward.terms_ar}
                      </p>
                    )}
                  </div>

                  {/* Claim & Use Now Actions */}
                  <div className="mt-5 grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => void handleClaimReward(false)}
                      className="py-3 px-3 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/20 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                      <span>استلام الجائزة</span>
                    </button>
                    <button
                      onClick={() => void handleClaimReward(true)}
                      className="py-3 px-3 rounded-2xl bg-gradient-to-l from-amber-400 to-amber-500 text-[#21070A] font-black text-xs flex items-center justify-center gap-1.5 shadow-lg transition hover:brightness-105"
                    >
                      <ShoppingBag className="w-4 h-4" />
                      <span>استخدمها الآن</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* 3D PERSPECTIVE CHEST + SMOKE EMERGENCE */
                <>
                  <h2 className="text-lg font-black text-white">
                    {selectedBox?.name_ar || 'صندوق اطلبها الذهبي'}
                  </h2>
                  {selectedBox?.description_ar && (
                    <p className="text-xs text-amber-100/80 mt-1 max-w-xs">{selectedBox.description_ar}</p>
                  )}

                  {/* Chest Container */}
                  <div
                    className={`relative my-6 flex items-center justify-center ${
                      stagePhase === 'opening'
                        ? 'rw-chest-shake'
                        : stagePhase === 'smoke_intro'
                        ? 'rw-chest-emerge'
                        : 'rw-chest-hover'
                    }`}
                    style={{ perspective: 900 }}
                  >
                    {/* Golden Halo Behind Chest */}
                    <div
                      className="absolute w-44 h-44 rounded-full blur-2xl pointer-events-none transition-all duration-700"
                      style={{
                        background:
                          stagePhase === 'opening'
                            ? 'radial-gradient(circle, rgba(251,191,36,0.95) 0%, rgba(217,119,6,0.4) 55%, transparent 75%)'
                            : canOpenSelected
                            ? 'radial-gradient(circle, rgba(251,191,36,0.58) 0%, rgba(169,34,36,0.28) 60%, transparent 80%)'
                            : 'radial-gradient(circle, rgba(255,255,255,0.16) 0%, transparent 72%)',
                      }}
                    />

                    {/* Custom Box Image or Crafted 3D SVG Otlobha Luxury Chest */}
                    {selectedBox?.image_url ? (
                      <img
                        src={selectedBox.image_url}
                        alt={selectedBox.name_ar}
                        className="relative z-10 w-40 h-40 object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.65)]"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <svg
                        viewBox="0 0 220 190"
                        className="relative z-10 w-48 h-40 drop-shadow-[0_20px_28px_rgba(0,0,0,0.7)]"
                        aria-label="صندوق مكافآت اطلبها"
                      >
                        <defs>
                          <linearGradient id="otlobhaWood" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={primaryColor} />
                            <stop offset="100%" stopColor="#4B0B0D" />
                          </linearGradient>
                          <linearGradient id="otlobhaGold" x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0%" stopColor="#FEF3C7" />
                            <stop offset="45%" stopColor="#F59E0B" />
                            <stop offset="100%" stopColor="#B45309" />
                          </linearGradient>
                          <radialGradient id="otlobhaGlow" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stopColor="#FFFBEB" />
                            <stop offset="60%" stopColor="#FBBF24" stopOpacity="0.6" />
                            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
                          </radialGradient>
                        </defs>

                        {/* Floor shadow */}
                        <ellipse cx="110" cy="172" rx="76" ry="12" fill="rgba(0,0,0,0.45)" />

                        {/* Inner Golden Glow when Opening */}
                        {stagePhase === 'opening' && (
                          <ellipse cx="110" cy="86" rx="78" ry="44" fill="url(#otlobhaGlow)" />
                        )}

                        {/* Chest Base Body */}
                        <rect
                          x="34"
                          y="84"
                          width="152"
                          height="82"
                          rx="14"
                          fill="url(#otlobhaWood)"
                          stroke="url(#otlobhaGold)"
                          strokeWidth="5"
                        />
                        {/* Gold Vertical Straps */}
                        <rect x="64" y="84" width="14" height="82" fill="url(#otlobhaGold)" opacity="0.92" />
                        <rect x="142" y="84" width="14" height="82" fill="url(#otlobhaGold)" opacity="0.92" />

                        {/* Hinged 3D Chest Lid */}
                        <g
                          style={{
                            transformOrigin: '110px 84px',
                            transform:
                              stagePhase === 'opening'
                                ? 'translateY(-22px) rotate(-14deg) scaleY(0.84)'
                                : 'translateY(0px) rotate(0deg)',
                            transition: 'transform 0.65s cubic-bezier(0.22, 1, 0.36, 1)',
                          }}
                        >
                          <path
                            d="M30 86 C30 42, 60 28, 110 28 C160 28, 190 42, 190 86 Z"
                            fill="url(#otlobhaWood)"
                            stroke="url(#otlobhaGold)"
                            strokeWidth="5"
                          />
                          <path
                            d="M64 34 L78 32 L78 86 L64 86 Z"
                            fill="url(#otlobhaGold)"
                            opacity="0.92"
                          />
                          <path
                            d="M142 32 L156 34 L156 86 L142 86 Z"
                            fill="url(#otlobhaGold)"
                            opacity="0.92"
                          />
                          <rect x="28" y="78" width="164" height="12" rx="5" fill="url(#otlobhaGold)" />
                        </g>

                        {/* Center Golden Lock Emblem */}
                        <circle
                          cx="110"
                          cy="94"
                          r="19"
                          fill="#24080B"
                          stroke="url(#otlobhaGold)"
                          strokeWidth="4.5"
                        />
                        <circle
                          cx="110"
                          cy="91"
                          r="5"
                          fill={canOpenSelected || stagePhase === 'opening' ? '#FDE68A' : '#94A3B8'}
                        />
                        <path
                          d="M107 95 L113 95 L115 104 L105 104 Z"
                          fill={canOpenSelected || stagePhase === 'opening' ? '#FDE68A' : '#94A3B8'}
                        />
                      </svg>
                    )}
                  </div>

                  {/* Keys Progress Meter */}
                  <div className="w-full max-w-xs bg-black/35 border border-white/10 rounded-2xl p-3.5 mb-4">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-bold text-amber-200 flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-amber-400" />
                        <span>مفاتيحك: {currentKeys} / {requiredKeys}</span>
                      </span>
                      <span className="font-black text-white">{progressPct}%</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-700"
                        style={{
                          width: `${progressPct}%`,
                          background: `linear-gradient(90deg, ${accentColor}, #FDE68A)`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-amber-100/80 mt-2">
                      {remainingKeys === 0
                        ? 'ممتاز! لديك مفاتيح كافية لفتح هذا الصندوق الآن'
                        : `متبقي لك ${remainingKeys} ${remainingKeys === 1 ? 'مفتاح' : 'مفاتيح'} فقط لفتح هذا الصندوق`}
                    </p>
                  </div>

                  {/* Primary Action Button */}
                  <button
                    onClick={() => void handleOpenChest()}
                    disabled={!isLoggedIn ? false : !canOpenSelected || isOpeningApi}
                    className={`w-full max-w-xs py-3.5 px-6 rounded-2xl font-black text-sm flex items-center justify-center gap-2 transition shadow-lg ${
                      !isLoggedIn || canOpenSelected
                        ? 'bg-gradient-to-l from-amber-400 via-amber-500 to-yellow-400 text-[#21070A] hover:brightness-105 active:scale-[0.98]'
                        : 'bg-white/10 text-white/55 border border-white/10 cursor-not-allowed'
                    }`}
                  >
                    {isOpeningApi ? (
                      <>
                        <Sparkles className="w-4 h-4 animate-spin" />
                        <span>جارٍ فتح الصندوق وكشف جائزتك...</span>
                      </>
                    ) : !isLoggedIn ? (
                      <>
                        <KeyRound className="w-4 h-4" />
                        <span>سجّل الدخول لفتح صندوقك</span>
                      </>
                    ) : canOpenSelected ? (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>افتح صندوقك ({requiredKeys} مفاتيح)</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-4 h-4" />
                        <span>
                          {selectedBox?.cannot_open_reason_ar
                            ? selectedBox.cannot_open_reason_ar
                            : selectedBox?.user_reached_max_opens
                            ? 'استنفدت مرات فتح هذا الصندوق'
                            : remainingKeys > 0
                            ? `أكمل طلباتك لجمع ${remainingKeys} ${remainingKeys === 1 ? 'مفتاح' : 'مفاتيح'}`
                            : 'هذا الصندوق غير متاح للفتح حاليًا'}
                        </span>
                      </>
                    )}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* All Available Chests Selector */}
          {boxes.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2 px-1">
                <h3 className="text-sm font-black text-slate-900">صناديق وحملات اطلبها</h3>
                <span className="text-[11px] font-bold text-slate-500">{boxes.length} صناديق متاحة</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {boxes.map((box) => {
                  const isSelected = box.id === selectedBox?.id;
                  const ready = Boolean(box.can_open);
                  return (
                    <button
                      key={box.id}
                      onClick={() => handleSelectBox(box.id)}
                      className={`text-right p-3.5 rounded-2xl border transition flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'bg-[#FFF5F5] border-[#A92224] shadow-sm'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-black text-sm text-slate-900">{box.name_ar}</span>
                          {ready && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                              جاهز للفتح!
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                          {box.description_ar || 'يحتوي على خصومات وتوصيل مجاني وهدايا متاجر اطلبها'}
                        </p>
                        <div className="mt-2 flex items-center gap-2 text-[11px] font-bold text-slate-600">
                          <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg">
                            <KeyRound className="w-3 h-3" />
                            {box.required_keys} مفاتيح
                          </span>
                          <span className="text-slate-400">•</span>
                          <span>{(box.prizes || []).length} جوائز داخل الصندوق</span>
                        </div>
                      </div>
                      <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#A92224] to-amber-600 text-white flex items-center justify-center shrink-0">
                        <Gift className="w-5 h-5" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Prizes Preview inside Selected Box */}
          {selectedBox?.prizes?.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <h3 className="text-xs font-black text-slate-900 mb-3 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span>الجوائز الممكن ربحها من «{selectedBox.name_ar}»</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selectedBox.prizes.map((p: any) => (
                  <div
                    key={p.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center gap-2.5"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#FFF5F5] text-[#A92224] flex items-center justify-center shrink-0">
                      {p.reward_type === 'free_delivery' ? (
                        <Truck className="w-4 h-4" />
                      ) : p.reward_type === 'free_product' || p.reward_type === 'bogo' ? (
                        <Gift className="w-4 h-4" />
                      ) : (
                        <Tag className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">{p.name_ar}</p>
                      <p className="text-[10px] text-slate-500 truncate">{getRewardBadgeValue(p)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* How to Earn Keys Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <h3 className="text-xs font-black text-slate-900 mb-2 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-amber-600" />
              <span>كيف تجمع المفاتيح في اطلبها؟</span>
            </h3>
            <ul className="space-y-1.5 text-xs text-slate-600">
              <li>• تحصل على <strong className="text-slate-900">{settings.keys_per_completed_order || 1} مفتاح</strong> تلقائيًا فور تسليم كل طلب مكتمل.</li>
              {Number(settings.bonus_keys_on_threshold || 0) > 0 && Number(settings.bonus_order_threshold || 0) > 0 && (
                <li>
                  • تحصل على <strong className="text-amber-700">+{settings.bonus_keys_on_threshold} مفتاح إضافي</strong> عند إتمام طلب بقيمة {settings.bonus_order_threshold} ج.م أو أكثر.
                </li>
              )}
              <li>• لا تُحتسب مفاتيح على الطلبات الملغاة، وتُحفظ جوائزك مباشرة في قسم «مكافآتي» لاستخدامها في السلة.</li>
            </ul>
          </div>
        </div>
      )}

      {/* TAB: SCRATCH COUPON («كوبون الخدش») — beside boxes and my rewards */}
      {activeTab === 'scratch' && (
        <div className="pb-3">
          <ScratchCouponCard onKeysChanged={() => void loadRewards()} onRequireLogin={onRequireLogin} />
        </div>
      )}

      {/* TAB 2: MY REWARDS («مكافآتي») */}
      {activeTab === 'my_rewards' && (
        <div className="p-3 space-y-3">
          <div className="flex gap-2">
            <button
              onClick={() => setMyRewardsFilter('available')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold ${
                myRewardsFilter === 'available'
                  ? 'bg-[#A92224] text-white'
                  : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              متاحة للاستخدام ({availableRewards.length})
            </button>
            <button
              onClick={() => setMyRewardsFilter('past')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold ${
                myRewardsFilter === 'past'
                  ? 'bg-[#A92224] text-white'
                  : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              سابقة / مستخدمة ({pastRewards.length})
            </button>
          </div>

          {(myRewardsFilter === 'available' ? availableRewards : pastRewards).length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
              <Ticket className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-black text-slate-800">
                {myRewardsFilter === 'available' ? 'لا توجد مكافآت متاحة حاليًا' : 'لا توجد مكافآت سابقة بعد'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                اجمع المفاتيح من طلباتك المكتملة وافتح الصناديق للحصول على خصومات وتوصيل مجاني وهدايا!
              </p>
              {myRewardsFilter === 'available' && (
                <button
                  onClick={() => setActiveTab('chests')}
                  className="mt-4 px-4 py-2 rounded-xl bg-[#A92224] text-white text-xs font-extrabold"
                >
                  استعراض الصناديق
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {(myRewardsFilter === 'available' ? availableRewards : pastRewards).map((rw) => {
                const isAvail = rw.status === 'available' && rw.approval_status === 'approved';
                const statusLabel =
                  rw.approval_status === 'pending'
                    ? 'بانتظار موافقة الإدارة'
                    : rw.status === 'available'
                    ? 'متاحة للاستخدام'
                    : rw.status === 'reserved'
                    ? 'محجوزة على طلب جاري'
                    : rw.status === 'used'
                    ? 'تم استخدامها'
                    : 'منتهية الصلاحية';
                return (
                  <div
                    key={rw.id}
                    className={`bg-white rounded-2xl border p-4 shadow-sm ${
                      isAvail ? 'border-amber-200' : 'border-slate-200 opacity-80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 rounded-lg bg-[#FFF5F5] text-[#A92224] text-[10px] font-black">
                            {getRewardBadgeValue(rw)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${
                              isAvail
                                ? 'bg-emerald-50 text-emerald-700'
                                : rw.status === 'reserved'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <h4 className="font-black text-sm text-slate-900 mt-1.5">{rw.reward_name_ar}</h4>
                        {rw.source_type === 'scratch_coupon' && rw.coupon_code && (
                          <p className="mt-1 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-50 border border-dashed border-amber-300 text-amber-800 text-[11px] font-black" dir="ltr">
                            🎟️ {rw.coupon_code}
                          </p>
                        )}
                        {rw.reward_description_ar && (
                          <p className="text-xs text-slate-500 mt-0.5">{rw.reward_description_ar}</p>
                        )}
                      </div>
                      <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                        <Gift className="w-5 h-5" />
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      {Number(rw.min_order_amount || 0) > 0 && (
                        <span>الحد الأدنى: {Number(rw.min_order_amount)} ج.م</span>
                      )}
                      {rw.merchant_name_ar && (
                        <span className="inline-flex items-center gap-1 text-slate-700 font-bold">
                          <Store className="w-3 h-3" />
                          {rw.merchant_name_ar}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        تنتهي: {formatExpiry(rw.expires_at)}
                      </span>
                    </div>

                    {rw.terms_ar && (
                      <p className="mt-1.5 text-[11px] text-slate-400">{rw.terms_ar}</p>
                    )}

                    {isAvail && (
                      <button
                        onClick={() => onUseRewardNow(rw)}
                        className="mt-3 w-full py-2.5 rounded-xl bg-[#A92224] hover:bg-[#8E1B1D] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition"
                      >
                        <ShoppingBag className="w-4 h-4" />
                        <span>استخدمها الآن في السلة</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: KEY HISTORY */}
      {activeTab === 'history' && (
        <div className="p-3 space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-white rounded-2xl border border-slate-200 p-3 text-center">
              <p className="text-[11px] text-slate-500">المتاحة الآن</p>
              <p className="text-lg font-black text-amber-600 mt-0.5">{account.available_keys || 0}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-3 text-center">
              <p className="text-[11px] text-slate-500">إجمالي المكتسب</p>
              <p className="text-lg font-black text-slate-900 mt-0.5">{account.total_keys_earned || 0}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-3 text-center">
              <p className="text-[11px] text-slate-500">المستخدمة</p>
              <p className="text-lg font-black text-[#A92224] mt-0.5">{account.keys_spent || 0}</p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
            {(data?.key_history || []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                لا توجد حركات مفاتيح بعد — أكمل أول طلب لبدء جمع المفاتيح!
              </div>
            ) : (
              (data?.key_history || []).map((row: any) => {
                const delta = Number(row.delta_keys || 0);
                return (
                  <div key={row.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900">{row.note_ar || row.reason_type}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {row.created_at ? new Date(row.created_at).toLocaleString('ar-EG') : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2.5 py-1 rounded-xl text-xs font-black ${
                        delta >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {delta >= 0 ? `+${delta}` : delta} 🔑
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
