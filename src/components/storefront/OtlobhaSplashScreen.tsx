import React, { useEffect, useState } from 'react';

let hasShownWebColdSplash = false;

interface Props {
  onDone?: () => void;
}

/**
 * Animated cold-launch splash screen for Otlobha Customer App (Web).
 * Displays the official Otlobha logo (`/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg`) with a smooth
 * scale + fade-in (~850ms), reveals «كل حاجة أقرب ليك», and cross-fades cleanly (~2.05s total).
 * Plays once per cold app launch; never re-triggers on navigation or tab focus return.
 */
export const OtlobhaSplashScreen: React.FC<Props> = ({ onDone }) => {
  const [visible, setVisible] = useState<boolean>(() => !hasShownWebColdSplash);
  const [phase, setPhase] = useState<'enter' | 'logo' | 'tagline' | 'exit'>(() =>
    hasShownWebColdSplash ? 'exit' : 'enter'
  );

  useEffect(() => {
    if (hasShownWebColdSplash) {
      setVisible(false);
      onDone?.();
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setPhase('tagline');
      const exitTimer = window.setTimeout(() => setPhase('exit'), 900);
      const doneTimer = window.setTimeout(() => {
        hasShownWebColdSplash = true;
        setVisible(false);
        onDone?.();
      }, 1200);
      return () => {
        window.clearTimeout(exitTimer);
        window.clearTimeout(doneTimer);
      };
    }

    const rafId = window.requestAnimationFrame(() => {
      setPhase('logo');
    });
    const taglineTimer = window.setTimeout(() => {
      setPhase('tagline');
    }, 680);
    const exitTimer = window.setTimeout(() => {
      setPhase('exit');
    }, 1780);
    const doneTimer = window.setTimeout(() => {
      hasShownWebColdSplash = true;
      setVisible(false);
      onDone?.();
    }, 2120);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(taglineTimer);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onDone]);

  if (!visible) return null;

  const logoShown = phase === 'logo' || phase === 'tagline' || phase === 'exit';
  const taglineShown = phase === 'tagline' || phase === 'exit';
  const exiting = phase === 'exit';

  return (
    <div
      dir="rtl"
      role="status"
      aria-label="جاري فتح تطبيق اطلبها"
      className={`fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-[linear-gradient(135deg,#6E1216_0%,#A92224_55%,#F5A623_130%)] transition-opacity duration-300 ease-in-out ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <span className="absolute w-40 h-40 rounded-full bg-white/10 -top-10 -left-10 animate-pulse" />
        <span className="absolute w-24 h-24 rounded-full bg-[#F5A623]/25 top-1/4 right-6 animate-bounce" />
        <span className="absolute w-56 h-56 rounded-full bg-white/10 -bottom-20 -right-16 animate-pulse" />
        <span className="absolute w-14 h-14 rounded-full bg-white/15 bottom-1/4 left-10 animate-bounce" />
      </div>

      <div className="relative flex flex-col items-center justify-center px-7 text-center select-none">
        <div
          className={`transition-all duration-700 ease-out will-change-transform ${
            logoShown ? 'opacity-100 scale-100' : 'opacity-0 scale-[0.84]'
          }`}
        >
          <div className="w-[168px] h-[168px] mx-auto p-3.5 rounded-[40px] bg-[#FFF7EC] shadow-[0_14px_28px_rgba(0,0,0,0.22)]">
            <img
              src="/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg"
              alt="شعار اطلبها"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover rounded-[28px]"
            />
          </div>
          <h1 className="mt-7 text-[44px] leading-[1.1] font-black text-white">اطلبها</h1>
        </div>

        <div
          aria-hidden="true"
          className={`hidden transition-all duration-500 ease-out origin-center ${
            taglineShown ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-0'
          }`}
        />

        <p
          className={`mt-3 text-[19px] leading-[1.5] font-bold text-[#FFF7EC] transition-all duration-500 ease-out will-change-transform ${
            taglineShown ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
          }`}
        >
          طلبك من قلب المنزلة… يوصل لباب بيتك
        </p>
        <p className={`mt-2 text-[14.5px] leading-[1.5] font-medium text-white/[0.88] transition-all duration-500 ${taglineShown ? 'opacity-100' : 'opacity-0'}`}>
          أكل ومشتريات وخدمات أهل المنزلة في مكان واحد
        </p>
        <div className="mt-[34px] h-[5px] w-[150px] mx-auto rounded-full bg-white/[0.28] overflow-hidden" aria-hidden="true">
          <div className={`h-full rounded-full bg-[#FFF7EC] transition-all duration-[1700ms] ease-out ${logoShown ? 'w-full' : 'w-0'}`} />
        </div>
      </div>
    </div>
  );
};
