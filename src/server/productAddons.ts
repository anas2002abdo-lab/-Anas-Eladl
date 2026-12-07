export interface ProductAddonOption {
  label: string;
  price: number;
}

const MAX_ADDONS_PER_PRODUCT = 40;
const MAX_ADDON_LABEL_LEN = 80;
const MAX_ADDON_PRICE = 50000;

export function normalizeAddonLabelKey(label: string): string {
  return String(label || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function sanitizeAddonPrice(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(String(raw ?? '0').trim().replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(MAX_ADDON_PRICE, Math.round(num * 100) / 100);
}

/**
 * Parses loose Arabic/English add-on strings such as:
 * "إضافة كاتشب (+5 ج.م)، إضافة شطة (مجانًا)، بدون مخلل"
 * or "كاتشب:5, شطة:0, بدون خس"
 */
export function parseAddonsFromText(rawText: unknown): ProductAddonOption[] {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const tokens = text
    .split(/[،,\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: ProductAddonOption[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    if (out.length >= MAX_ADDONS_PER_PRODUCT) break;
    let label = token;
    let price = 0;

    // 1) "label (+5 ج.م)" or "label (5 ج.م)" or "label (مجانًا)"
    const parenMatch = token.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    if (parenMatch) {
      const inner = parenMatch[2].trim();
      const numMatch = inner.match(/([+-]?\d+(?:[.,]\d+)?)/);
      if (numMatch) {
        price = sanitizeAddonPrice(numMatch[1]);
        label = parenMatch[1].trim();
      } else if (/مجان|بدون\s*سعر|free/i.test(inner)) {
        price = 0;
        label = parenMatch[1].trim();
      }
    } else {
      // 2) "label : 5" or "label +5 ج.م"
      const colonIdx = token.lastIndexOf(':');
      if (colonIdx > 0) {
        const right = token.slice(colonIdx + 1).trim();
        const rightNum = right.match(/^([+-]?\d+(?:[.,]\d+)?)(?:\s*(?:ج\.?م|جنيه|egp))?$/i);
        if (rightNum) {
          price = sanitizeAddonPrice(rightNum[1]);
          label = token.slice(0, colonIdx).trim();
        }
      } else {
        const plusMatch = token.match(/^(.*?)\s*\+\s*(\d+(?:[.,]\d+)?)\s*(?:ج\.?م|جنيه|egp)?$/i);
        if (plusMatch && plusMatch[1].trim()) {
          price = sanitizeAddonPrice(plusMatch[2]);
          label = plusMatch[1].trim();
        }
      }
    }

    const cleanLabel = label.replace(/\s+/g, ' ').trim().slice(0, MAX_ADDON_LABEL_LEN);
    if (!cleanLabel) continue;
    const key = normalizeAddonLabelKey(cleanLabel);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: cleanLabel, price });
  }

  return out;
}

export function normalizeProductAddonsList(rawAddons: unknown): ProductAddonOption[] {
  let list: unknown[] = [];
  if (Array.isArray(rawAddons)) {
    list = rawAddons;
  } else if (typeof rawAddons === 'string' && rawAddons.trim()) {
    const trimmed = rawAddons.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        return parseAddonsFromText(trimmed);
      }
    } else {
      return parseAddonsFromText(trimmed);
    }
  }

  const out: ProductAddonOption[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (out.length >= MAX_ADDONS_PER_PRODUCT) break;
    if (typeof item === 'string') {
      for (const parsed of parseAddonsFromText(item)) {
        const key = normalizeAddonLabelKey(parsed.label);
        if (!seen.has(key) && out.length < MAX_ADDONS_PER_PRODUCT) {
          seen.add(key);
          out.push(parsed);
        }
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawLabel = String(rec.label ?? rec.name_ar ?? rec.name ?? '').trim();
    const cleanLabel = rawLabel.replace(/\s+/g, ' ').trim().slice(0, MAX_ADDON_LABEL_LEN);
    if (!cleanLabel) continue;
    const key = normalizeAddonLabelKey(cleanLabel);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      label: cleanLabel,
      price: sanitizeAddonPrice(rec.price),
    });
  }

  return out;
}

export function formatProductAddonsText(addons: ProductAddonOption[]): string {
  if (!Array.isArray(addons) || addons.length === 0) return '';
  return addons
    .map((a) => (a.price > 0 ? `${a.label} (+${a.price} ج.م)` : a.label))
    .join('، ')
    .slice(0, 1500);
}

/**
 * Resolves canonical persisted `{ addons, addons_json, addons_text }` when creating or updating a product.
 * Supports either structured `addons` / `addons_json` OR legacy `addons_text` updates cleanly.
 */
export function resolveCanonicalProductAddonsUpdate(input: {
  addons?: unknown;
  addons_json?: unknown;
  addons_text?: unknown;
  existing_addons_json?: unknown;
  existing_addons_text?: unknown;
}): {
  addons: ProductAddonOption[];
  addons_json: string;
  addons_text: string;
} {
  const hasExplicitArray = input.addons !== undefined || input.addons_json !== undefined;
  const hasExplicitText = input.addons_text !== undefined;

  let addons: ProductAddonOption[];
  if (hasExplicitArray) {
    addons = normalizeProductAddonsList(input.addons !== undefined ? input.addons : input.addons_json);
    if (addons.length === 0 && hasExplicitText && String(input.addons_text || '').trim()) {
      addons = parseAddonsFromText(input.addons_text);
    }
  } else if (hasExplicitText) {
    addons = parseAddonsFromText(input.addons_text);
  } else {
    addons = resolveProductAddonsFromRow({
      addons_json: input.existing_addons_json,
      addons_text: input.existing_addons_text,
    });
  }

  return {
    addons,
    addons_json: JSON.stringify(addons),
    addons_text: addons.length > 0 ? formatProductAddonsText(addons) : '',
  };
}

export function resolveProductAddonsFromRow(row: {
  addons_json?: unknown;
  addons_text?: unknown;
}): ProductAddonOption[] {
  const fromJson = normalizeProductAddonsList(row?.addons_json);
  if (fromJson.length > 0) return fromJson;
  return parseAddonsFromText(row?.addons_text);
}

/**
 * Server-authoritative order item add-on resolution:
 * Matches requested client add-on labels strictly against configured product add-ons in DB
 * and uses the authoritative price stored in DB (never trusting client prices).
 */
export function resolveSelectedOrderItemAddons(
  productRow: { addons_json?: unknown; addons_text?: unknown },
  rawRequestedAddons: unknown
): { selected: ProductAddonOption[]; addonsUnitTotal: number } {
  if (!Array.isArray(rawRequestedAddons) || rawRequestedAddons.length === 0) {
    return { selected: [], addonsUnitTotal: 0 };
  }
  const available = resolveProductAddonsFromRow(productRow);
  if (available.length === 0) {
    return { selected: [], addonsUnitTotal: 0 };
  }

  const byKey = new Map<string, ProductAddonOption>();
  for (const opt of available) {
    byKey.set(normalizeAddonLabelKey(opt.label), opt);
  }

  const selected: ProductAddonOption[] = [];
  const pickedKeys = new Set<string>();
  let addonsUnitTotal = 0;

  for (const raw of rawRequestedAddons.slice(0, MAX_ADDONS_PER_PRODUCT)) {
    const rawLabel =
      typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object'
        ? String((raw as Record<string, unknown>).label ?? (raw as Record<string, unknown>).name_ar ?? (raw as Record<string, unknown>).name ?? '')
        : '';
    const key = normalizeAddonLabelKey(rawLabel);
    if (!key || pickedKeys.has(key)) continue;
    const matched = byKey.get(key);
    if (!matched) continue;
    pickedKeys.add(key);
    selected.push({ label: matched.label, price: matched.price });
    addonsUnitTotal += matched.price;
  }

  return {
    selected,
    addonsUnitTotal: Math.round(addonsUnitTotal * 100) / 100,
  };
}

export function formatOrderItemSummaryLine(item: {
  name_ar: string;
  quantity: number;
  addons?: ProductAddonOption[];
}): string {
  const base = `${item.name_ar} × ${item.quantity}`;
  const addons = Array.isArray(item.addons) ? item.addons : [];
  if (addons.length === 0) return base;
  const addonsDesc = addons
    .map((a) => (a.price > 0 ? `${a.label} (+${a.price} ج.م)` : a.label))
    .join('، ');
  return `${base} [إضافات: ${addonsDesc}]`;
}
