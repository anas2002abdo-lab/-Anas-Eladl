import React from 'react';
import { BarChart2, CheckCircle2, ExternalLink, Play } from 'lucide-react';
import {
  countPollVotes,
  extractYoutubeEmbedUrl,
  getSafeMediaUrl,
  getSelectedPollOption,
  getTotalPollVotes,
  isDirectVideoUrl,
  parseRichChatMessage,
} from '../lib/autoChatMessage.ts';
import type { OrderChatMessage } from '../shared/types.ts';

interface RichOrderChatBodyProps {
  message: OrderChatMessage;
  isAr?: boolean;
  canVote?: boolean;
  voting?: boolean;
  localSelectedOption?: string | null;
  voterKeyCandidates?: string[];
  onVote?: (option: string) => void;
  onPreviewImage?: (url: string) => void;
}

export function RichOrderChatBody({
  message,
  isAr = true,
  canVote = false,
  voting = false,
  localSelectedOption = null,
  voterKeyCandidates = [],
  onVote,
  onPreviewImage,
}: RichOrderChatBodyProps) {
  const rich = parseRichChatMessage(message);

  if (!rich) {
    if (!message.message_text) return null;
    return <p className="text-xs leading-relaxed whitespace-pre-wrap">{message.message_text}</p>;
  }

  const safeImageUrl =
    rich.type === 'image' ? getSafeMediaUrl(rich.media_url, true) : null;
  const showEmbeddedImage = Boolean(
    safeImageUrl && safeImageUrl !== String(message.image_url || '').trim()
  );
  const safeVideoUrl =
    rich.type === 'video' ? getSafeMediaUrl(rich.media_url, false) : null;
  const youtubeEmbed = safeVideoUrl ? extractYoutubeEmbedUrl(safeVideoUrl) : null;
  const directVideo = safeVideoUrl ? isDirectVideoUrl(safeVideoUrl) : false;

  const totalVotes =
    rich.type === 'poll' ? getTotalPollVotes(rich.poll_options, rich.votes) : 0;
  const selectedOpt =
    rich.type === 'poll'
      ? getSelectedPollOption(message, rich, voterKeyCandidates, localSelectedOption)
      : null;

  return (
    <div className="space-y-2">
      {rich.text && (
        <p className="text-xs leading-relaxed whitespace-pre-wrap font-medium text-slate-900">
          {rich.text}
        </p>
      )}

      {showEmbeddedImage && safeImageUrl && (
        <button
          type="button"
          onClick={() => onPreviewImage?.(safeImageUrl)}
          className="block rounded-xl overflow-hidden border border-slate-200 bg-white"
        >
          <img
            src={safeImageUrl}
            alt={rich.text || 'Attachment'}
            referrerPolicy="no-referrer"
            className="max-h-56 w-auto object-cover"
          />
        </button>
      )}

      {safeVideoUrl && (
        <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-900 text-white">
          {youtubeEmbed ? (
            <div className="aspect-video w-full">
              <iframe
                src={youtubeEmbed}
                title={rich.text || 'Video'}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          ) : directVideo ? (
            <video
              controls
              playsInline
              preload="metadata"
              src={safeVideoUrl}
              className="w-full max-h-56 bg-black"
            />
          ) : null}
          <a
            href={safeVideoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold"
          >
            <span className="inline-flex items-center gap-1.5">
              <Play className="w-3.5 h-3.5 text-orange-400" />
              <span>{isAr ? 'مشاهدة الفيديو' : 'Watch Video'}</span>
            </span>
            <ExternalLink className="w-3.5 h-3.5 text-slate-300" />
          </a>
        </div>
      )}

      {rich.type === 'poll' && rich.poll_options.length > 0 && (
        <div className="rounded-xl border border-indigo-200 bg-white/95 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-800 font-bold">
            <span className="inline-flex items-center gap-1">
              <BarChart2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'اختر تقييمك' : 'Poll'}</span>
            </span>
            <span className="text-[10px] font-mono-num text-slate-500">
              {totalVotes} {isAr ? 'صوت' : 'votes'}
            </span>
          </div>

          <div className="space-y-1.5">
            {rich.poll_options.map((opt) => {
              const votesForOpt = countPollVotes(rich.votes, opt);
              const pct = totalVotes > 0 ? Math.round((votesForOpt / totalVotes) * 100) : 0;
              const isSelected = selectedOpt === opt;

              return (
                <button
                  key={opt}
                  type="button"
                  disabled={!canVote || voting}
                  onClick={() => canVote && !voting && onVote?.(opt)}
                  className={`relative w-full text-start rounded-lg border overflow-hidden transition px-2.5 py-2 text-xs ${
                    isSelected
                      ? 'border-indigo-600 bg-indigo-50/60 font-black text-indigo-950'
                      : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100/80 font-semibold text-slate-800'
                  } ${canVote && !voting ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <div
                    className={`absolute inset-y-0 start-0 transition-all duration-300 ${
                      isSelected ? 'bg-indigo-200/60' : 'bg-slate-200/50'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {isSelected && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      )}
                      <span className="truncate">{opt}</span>
                    </span>
                    <span className="text-[10px] font-mono-num text-slate-600 shrink-0">
                      {votesForOpt} ({pct}%)
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
