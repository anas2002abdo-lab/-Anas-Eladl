// Sized variants for images hosted on our own merchant-media endpoint.
// The endpoint already supports ?w=<px> and answers with a resized WebP,
// so a card/banner should never download the original full-size file.
// External image URLs are returned untouched (their hosts control sizing).
export function sizedMediaUrl(
  url: string | null | undefined,
  width: number,
): string {
  const raw = String(url || '').trim();
  if (!raw || !raw.includes('/api/public/merchant-media/')) return raw;
  try {
    const parsed = new URL(raw, 'https://otlobha.pages.dev');
    parsed.searchParams.set('w', String(width));
    return raw.startsWith('http') ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return raw;
  }
}

export function mediaSrcSet(
  url: string | null | undefined,
  widths: number[],
): string | undefined {
  const raw = String(url || '').trim();
  if (!raw || !raw.includes('/api/public/merchant-media/')) return undefined;
  return widths.map((w) => `${sizedMediaUrl(raw, w)} ${w}w`).join(', ');
}
