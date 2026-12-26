import { apiUrl } from '../../lib/apiBase.ts';

/**
 * سوق اطلبها (بيع المستعمل C2C) — عقد API 2026-12-25.
 * التواصل محادثة داخل المنصة فقط: مفيش رقم بائع ولا اتصال ولا واتساب
 * في أي رد للعميل، والإعلان الجديد بانتظار موافقة إدارة السوق (أحمد).
 */

export type MarketCondition = 'used' | 'good' | 'like_new' | 'new';
export type MarketStatus = 'pending' | 'approved' | 'rejected' | 'sold' | 'expired' | 'hidden';

export interface MarketListing {
  id: string;
  seller_id?: string;
  seller_name?: string;
  category_ar: string;
  title: string;
  description?: string;
  images?: string[];
  image_url?: string;
  thumb_url?: string;
  image_count?: number;
  condition: MarketCondition | string;
  price: number;
  zone_name?: string;
  is_negotiable?: boolean | number;
  moderation_status?: MarketStatus | string;
  rejection_reason?: string | null;
  likes_count?: number;
  liked_by_me?: boolean;
  reports_count?: number;
  created_at?: string;
  approved_at?: string | null;
  expires_at?: string | null;
  sold_at?: string | null;
  is_mine?: boolean;
}

export interface MarketChatThread {
  id?: string;
  chat_id?: string;
  listing_id?: string;
  listing_title?: string;
  other_name?: string;
  last_message?: string;
  last_message_at?: string;
  updated_at?: string;
  unread?: number;
}

export interface MarketMessage {
  id?: string;
  sender_role?: string;
  sender_name?: string;
  body: string;
  created_at?: string;
  is_mine?: boolean;
}

export interface MarketReport {
  id: string;
  listing_id: string;
  listing_title?: string;
  reporter_name?: string;
  reason: string;
  status: string;
  created_at?: string;
}

export interface MarketSupportThread {
  id: string;
  customer_id?: string;
  customer_name?: string;
  last_message?: string;
  last_message_at?: string;
  unread?: number;
  messages?: MarketMessage[];
}

export interface MarketAdminOverview {
  pending: MarketListing[];
  approved: MarketListing[];
  reports: MarketReport[];
  support: MarketSupportThread[];
  settings: { display_days: number; purge_after_days: number };
}

export const MARKET_CATEGORIES = ['الكل', 'موبايلات', 'أجهزة', 'أثاث', 'أخرى'];
export const MARKET_CONDITIONS: { key: MarketCondition; label: string }[] = [
  { key: 'used', label: 'مستعمل' },
  { key: 'good', label: 'حالة جيدة' },
  { key: 'like_new', label: 'كسر زيرو' },
  { key: 'new', label: 'جديد' },
];

export const conditionLabel = (raw?: string) =>
  MARKET_CONDITIONS.find((c) => c.key === raw)?.label || 'مستعمل';

export const listingImages = (m: MarketListing): string[] => {
  const imgs = (m.images || []).filter((u) => typeof u === 'string' && u.trim());
  const raw = imgs.length ? imgs : m.image_url ? [m.image_url] : [];
  return raw.map((u) => (u.startsWith('/') ? apiUrl(u) : u));
};

export const relativeTimeAr = (raw?: string | null) => {
  if (!raw) return 'منذ قليل';
  const ms = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms)) return 'منذ قليل';
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (diffMin < 2) return 'الآن';
  if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
  if (diffMin < 1440) return `منذ ${Math.floor(diffMin / 60)} ساعة`;
  if (diffMin < 10080) return `منذ ${Math.floor(diffMin / 1440)} يوم`;
  return new Date(ms).toLocaleDateString('ar-EG');
};

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    credentials: 'include',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options?.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالخادم');
  return data as T;
}

const asList = <T,>(data: any, keys: string[]): T[] => {
  if (Array.isArray(data)) return data as T[];
  for (const k of keys) if (Array.isArray(data?.[k])) return data[k] as T[];
  return [];
};

export const marketApi = {
  list: async (q = '', category = ''): Promise<MarketListing[]> => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (category.trim()) params.set('category', category.trim());
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return asList(await req(`/api/market${suffix}`), ['items', 'listings']);
  },
  detail: (id: string) => req<MarketListing>(`/api/market/${encodeURIComponent(id)}`),
  mine: async (): Promise<MarketListing[]> =>
    asList(await req('/api/market/mine'), ['items', 'listings']),
  create: (body: Record<string, unknown>) =>
    req<{ id: string; moderation_status: string }>('/api/market', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  update: (id: string, body: Record<string, unknown>) =>
    req(`/api/market/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  remove: (id: string) => req(`/api/market/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  markSold: (id: string) =>
    req(`/api/market/${encodeURIComponent(id)}/sold`, { method: 'POST', body: JSON.stringify({}) }),
  like: (id: string) =>
    req<{ liked: boolean; likes_count: number }>(`/api/market/${encodeURIComponent(id)}/like`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  report: (id: string, reason: string) =>
    req(`/api/market/${encodeURIComponent(id)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  openChat: (listingId: string) =>
    req<{ chat_id: string }>(`/api/market/${encodeURIComponent(listingId)}/chat`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  chats: async (): Promise<MarketChatThread[]> =>
    asList(await req('/api/market/chats'), ['chats', 'items']),
  chatMessages: async (chatId: string): Promise<MarketMessage[]> =>
    asList(await req(`/api/market/chats/${encodeURIComponent(chatId)}/messages`), ['messages', 'items']),
  sendChatMessage: (chatId: string, body: string) =>
    req(`/api/market/chats/${encodeURIComponent(chatId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),
  supportMessages: async (): Promise<MarketMessage[]> =>
    asList(await req('/api/market/support'), ['messages', 'items']),
  sendSupportMessage: (body: string) =>
    req('/api/market/support', { method: 'POST', body: JSON.stringify({ body }) }),

  // ---- إدارة السوق (أحمد) ----
  adminOverview: () => req<MarketAdminOverview>('/api/market/admin/overview'),
  moderate: (id: string, moderation_status: string, reason?: string) =>
    req(`/api/market/${encodeURIComponent(id)}/moderate`, {
      method: 'PATCH',
      body: JSON.stringify({ moderation_status, ...(reason ? { reason } : {}) }),
    }),
  updateSettings: (display_days: number, purge_after_days: number) =>
    req('/api/market/settings', {
      method: 'PUT',
      body: JSON.stringify({ display_days, purge_after_days }),
    }),
  updateReport: (reportId: string, status: 'resolved' | 'dismissed') =>
    req(`/api/market/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  adminSupportThreads: async (): Promise<MarketSupportThread[]> =>
    asList(await req('/api/market/admin/support'), ['threads', 'support', 'items']),
  adminSupportMessages: async (customerId: string): Promise<MarketMessage[]> =>
    asList(
      await req(`/api/market/admin/support/${encodeURIComponent(customerId)}/messages`),
      ['messages', 'items']
    ),
  adminSendSupport: (customerId: string, body: string) =>
    req(`/api/market/admin/support/${encodeURIComponent(customerId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body, sender_name: 'أحمد' }),
    }),
};
