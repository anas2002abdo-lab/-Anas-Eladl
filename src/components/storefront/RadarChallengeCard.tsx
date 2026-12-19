import React, { useEffect, useState } from 'react';
import { Radar } from 'lucide-react';
import { api } from '../../lib/api';

/** «رادار اطلبها – تحدي المفتاح» customer card. Hidden unless a challenge is pending. */
export const RadarChallengeCard: React.FC<{ onAnswered?: () => void }> = ({ onAnswered }) => {
  const [challenge, setChallenge] = useState<any | null>(null);
  const [result, setResult] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .getMyRadarChallenge()
      .then((res) => {
        if (alive && res.enabled && res.challenge) setChallenge(res.challenge);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!challenge && !result) return null;

  const answer = async (hasOrder: boolean) => {
    if (!challenge || busy) return;
    setBusy(true);
    try {
      const res = await api.answerRadarChallenge(challenge.id, hasOrder);
      setResult(res.message_ar || res.error || '');
      setChallenge(null);
      onAnswered?.();
    } catch {
      setResult('حصلت مشكلة، حاول تاني.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div dir="rtl" className="mx-3 mt-3 rounded-3xl bg-gradient-to-br from-[#A92224] to-[#D97706] text-white p-4 shadow-md">
      <div className="flex items-center gap-2 font-black">
        <Radar className="w-5 h-5" />
        <span>رادار اطلبها – تحدي المفتاح 🔑</span>
      </div>
      {result ? (
        <p className="mt-2 font-bold">{result}</p>
      ) : (
        <>
          <p className="mt-2 font-bold">{challenge.question_ar}</p>
          <div className="grid grid-cols-2 gap-2 mt-3">
            {(challenge.options || []).map((opt: any) => (
              <button
                key={String(opt.value)}
                type="button"
                disabled={busy}
                onClick={() => void answer(Boolean(opt.value))}
                className="rounded-2xl bg-white text-[#A92224] font-black py-3 disabled:opacity-60"
              >
                {opt.label_ar}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
