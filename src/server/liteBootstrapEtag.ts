import crypto from 'crypto';

// ETag revalidation for the customer lite-bootstrap poll (every 25s in the
// customer app). The payload is private customer data, so it must never use
// a public/shared cache: `private, no-cache` forces revalidation on every
// request, and a matching If-None-Match lets the server answer 304 with no
// body instead of resending orders/notifications/wallet unchanged.
export function computeLiteBootstrapEtag(serializedBody: string): string {
  return `W/"${crypto.createHash('sha256').update(serializedBody).digest('hex')}"`;
}

export function ifNoneMatchMatches(
  headerValue: string | string[] | undefined,
  etag: string,
): boolean {
  if (!headerValue) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  const normalize = (value: string) => value.trim().replace(/^W\//, '');
  const target = normalize(etag);
  return raw
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === '*' || normalize(part) === target);
}
