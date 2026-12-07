import type { OrderChatMessage, RichChatContent } from '../shared/types.ts';

export type ParsedRichChatMessage = {
  type: 'text' | 'image' | 'video' | 'poll';
  text: string;
  media_url: string;
  poll_options: string[];
  votes: Record<string, string[] | number>;
};

export function getSafeMediaUrl(raw: unknown, allowDataImage = false): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (allowDataImage && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(s)) {
    return s;
  }
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function extractYoutubeEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = u.pathname.replace(/^\//, '').split('/')[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (u.pathname.startsWith('/watch')) {
        videoId = u.searchParams.get('v') || '';
      } else if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.split('/')[2] || '';
      }
    }
    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
    return `https://www.youtube.com/embed/${videoId}`;
  } catch {
    return null;
  }
}

export function isDirectVideoUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

function normalizeRichObject(raw: Record<string, unknown>): ParsedRichChatMessage | null {
  const rawType = String(raw.type || '').trim();
  const hasRichMarker =
    'poll_options' in raw ||
    'votes' in raw ||
    'media_url' in raw ||
    ['text', 'image', 'video', 'poll'].includes(rawType);
  if (!hasRichMarker) return null;

  const type: ParsedRichChatMessage['type'] =
    rawType === 'image' || rawType === 'video' || rawType === 'poll' ? rawType : 'text';
  const text = String(raw.text ?? '');
  const media_url = String(raw.media_url ?? '').trim();
  const poll_options = Array.isArray(raw.poll_options)
    ? raw.poll_options.map((o) => String(o ?? '').trim()).filter(Boolean)
    : [];
  const votes: Record<string, string[] | number> = {};
  if (raw.votes && typeof raw.votes === 'object' && !Array.isArray(raw.votes)) {
    for (const [k, v] of Object.entries(raw.votes as Record<string, unknown>)) {
      const cleanKey = String(k || '').trim();
      if (!cleanKey) continue;
      if (Array.isArray(v)) {
        votes[cleanKey] = v.map((x) => String(x || '').trim()).filter(Boolean);
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        votes[cleanKey] = Math.max(0, Math.floor(v));
      }
    }
  }
  return { type, text, media_url, poll_options, votes };
}

export function parseRichChatMessage(
  msgOrText: Pick<OrderChatMessage, 'message_text' | 'rich_content'> | RichChatContent | string | null | undefined
): ParsedRichChatMessage | null {
  if (!msgOrText) return null;
  if (typeof msgOrText === 'object' && 'rich_content' in msgOrText && msgOrText.rich_content) {
    const normalized = normalizeRichObject(msgOrText.rich_content as unknown as Record<string, unknown>);
    if (normalized) return normalized;
  }
  if (typeof msgOrText === 'object' && 'type' in msgOrText && 'poll_options' in msgOrText) {
    return normalizeRichObject(msgOrText as unknown as Record<string, unknown>);
  }
  const rawText = typeof msgOrText === 'string' ? msgOrText : String(msgOrText.message_text || '');
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeRichObject(parsed as Record<string, unknown>);
  } catch {
    return null;
  }
}

export function countPollVotes(
  votes: Record<string, string[] | number> | undefined,
  option: string
): number {
  if (!votes) return 0;
  const target = option.trim();
  const entry = Object.entries(votes).find(([k]) => k.trim() === target)?.[1];
  if (!entry) return 0;
  if (Array.isArray(entry)) return entry.length;
  return Number.isFinite(entry) ? Number(entry) : 0;
}

export function getTotalPollVotes(
  pollOptions: string[],
  votes: Record<string, string[] | number> | undefined
): number {
  return pollOptions.reduce((sum, opt) => sum + countPollVotes(votes, opt), 0);
}

export function getSelectedPollOption(
  msg: Pick<OrderChatMessage, 'my_poll_vote'>,
  rich: ParsedRichChatMessage,
  voterKeyCandidates: string[],
  localSelection?: string | null
): string | null {
  if (localSelection && rich.poll_options.some((o) => o === localSelection)) {
    return localSelection;
  }
  for (const [opt, val] of Object.entries(rich.votes || {})) {
    if (Array.isArray(val) && voterKeyCandidates.some((vk) => vk && val.includes(vk))) {
      return opt.trim();
    }
  }
  if (msg.my_poll_vote) return msg.my_poll_vote;
  return null;
}
