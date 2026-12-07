import type { ProductAddonOption } from './types.ts';

export const RESTAURANT_ADDON_PRESETS: ProductAddonOption[] = [
  { label: 'إضافة كاتشب', price: 5 },
  { label: 'إضافة شطة', price: 0 },
  { label: 'بدون مخلل', price: 0 },
  { label: 'بدون خس', price: 0 },
  { label: 'جبنة زيادة', price: 15 },
  { label: 'صوص ثومية', price: 10 },
];

export function normalizeAddonLabelKey(label: unknown): string {
  return String(label ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function sanitizeAddonPrice(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

export function parseAddonsFromText(rawText: unknown): ProductAddonOption[] {
  const text = String(rawText ?? '').trim();
  if (!text) return [];
  const parts = text
    .split(/[،,\n;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: ProductAddonOption[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    let label = part;
    let price = 0;
    const colonIdx = part.indexOf(':');
    if (colonIdx > 0) {
      label = part.slice(0, colonIdx).trim();
      const rhs = part.slice(colonIdx + 1).replace(/[^\d.]/g, '');
      price = sanitizeAddonPrice(rhs);
    } else {
      const plusMatch = part.match(/^(.+?)\s*\(\s*\+?(\d+(?:\.\d+)?)\s*(?:ج\.?م|جنيه)?\s*\)\s*$/i);
      if (plusMatch) {
        label = plusMatch[1].trim();
        price = sanitizeAddonPrice(plusMatch[2]);
      } else {
        const inlinePlus = part.match(/^(.+?)\s*\+\s*(\d+(?:\.\d+)?)\s*(?:ج\.?م|جنيه)?\s*$/i);
        if (inlinePlus) {
          label = inlinePlus[1].trim();
          price = sanitizeAddonPrice(inlinePlus[2]);
        } else {
          label = part.replace(/\(\s*مجان[اً]?\s*\)/gi, '').trim();
          price = 0;
        }
      }
    }
    const cleanLabel = label.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!cleanLabel) continue;
    const key = normalizeAddonLabelKey(cleanLabel);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: cleanLabel, price });
    if (out.length >= 40) break;
  }
  return out;
}

export function normalizeProductAddonsList(
  addonsInput?: unknown,
  fallbackText?: unknown
): ProductAddonOption[] {
  if (Array.isArray(addonsInput)) {
    const out: ProductAddonOption[] = [];
    const seen = new Set<string>();
    for (const raw of addonsInput) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const label = String(obj.label ?? obj.name_ar ?? obj.name ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
      if (!label) continue;
      const key = normalizeAddonLabelKey(label);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        label,
        price: sanitizeAddonPrice(obj.price),
      });
      if (out.length >= 40) break;
    }
    if (out.length > 0) return out;
  }
  if (typeof addonsInput === 'string' && addonsInput.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(addonsInput);
      if (Array.isArray(parsed)) {
        const fromJson = normalizeProductAddonsList(parsed);
        if (fromJson.length > 0) return fromJson;
      }
    } catch {
      // ignore invalid JSON string
    }
  }
  return parseAddonsFromText(fallbackText);
}

export function formatProductAddonsText(addons: ProductAddonOption[]): string {
  return addons
    .filter((a) => a.label.trim().length > 0)
    .map((a) => {
      const p = sanitizeAddonPrice(a.price);
      return p > 0 ? `${a.label.trim()}: ${p}` : `${a.label.trim()}: 0`;
    })
    .join('، ');
}

export function makeCartLineKey(
  productId: string,
  addons?: ProductAddonOption[] | null
): string {
  const cleanId = String(productId || '').trim();
  const normalized = normalizeProductAddonsList(addons);
  if (normalized.length === 0) return cleanId;
  const sortedKeys = normalized
    .map((a) => normalizeAddonLabelKey(a.label))
    .sort()
    .join('|');
  return `${cleanId}::${encodeURIComponent(sortedKeys)}`;
}

export function baseProductIdFromCartKey(cartKey: string): string {
  const idx = cartKey.indexOf('::');
  return idx >= 0 ? cartKey.slice(0, idx) : cartKey;
}

export function computeCartQtyByProduct(
  cart: Record<string, number>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [key, qty] of Object.entries(cart || {})) {
    if (!qty || qty <= 0) continue;
    const pid = baseProductIdFromCartKey(key);
    counts[pid] = Math.round(((counts[pid] || 0) + qty) * 1000) / 1000;
  }
  return counts;
}

export function formatSelectedAddonsSummary(addons?: ProductAddonOption[]): string {
  if (!Array.isArray(addons) || addons.length === 0) return '';
  return addons
    .map((a) => (a.price > 0 ? `${a.label} (+${a.price} ج.م)` : `${a.label} (مجانًا)`))
    .join('، ');
}
