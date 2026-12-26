import crypto from 'crypto';
import { db } from './db.ts';

// Speed fix (2026-12-26): inline base64 images inside JSON payloads were
// the biggest load cost (market listings, main-category beads, bootstrap).
// Content-addressed persistence: a data-URL image is stored once in the
// existing merchant_branding_media table (already cloud-synced) under a
// hash id and thereafter referenced by a cacheable URL. The original rows
// (listings/categories/products) are never modified; this only adds a
// deduped copy the first time an image is served.

const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const MEDIA_PATH_RE = /^\/api\/public\/(?:merchant-media|service-media|cargo-media)\/[a-zA-Z0-9_-]{4,80}$/;

const persistedIds = new Set<string>();

export function persistInlineImage(dataUrl: string): string | null {
  const match = String(dataUrl || '').trim().match(DATA_URL_RE);
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const b64 = match[2].replace(/\s+/g, '');
  const id = `img_${crypto.createHash('sha256').update(b64).digest('hex').slice(0, 28)}`;
  if (!persistedIds.has(id)) {
    try {
      db.prepare('INSERT OR IGNORE INTO merchant_branding_media (id, mime_type, data_url) VALUES (?, ?, ?)').run(
        id,
        mime,
        `data:${mime};base64,${b64}`
      );
      persistedIds.add(id);
    } catch {
      return null;
    }
  }
  return `/api/public/merchant-media/${id}`;
}

/**
 * Turn an image reference into a cacheable URL at (at most) `width` px.
 * Data-URLs are persisted content-addressed; our own media paths get a
 * ?w= resize hint; external URLs pass through unchanged.
 */
export function publicImageUrl(raw: unknown, width?: number): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('data:')) {
    const persisted = persistInlineImage(val);
    if (!persisted) return val;
    return width ? `${persisted}?w=${width}` : persisted;
  }
  if (width && MEDIA_PATH_RE.test(val)) return `${val}?w=${width}`;
  return val;
}

export function isInlineImage(raw: unknown): boolean {
  return String(raw || '').trim().startsWith('data:');
}
