// Cloudflare Pages Function: proxies /ws/* WebSocket connections to the Otlobha backend.
export async function onRequest(context) {
  const { request, env } = context;
  const rawBackend = String(
    env.OTLOBHA_BACKEND_URL || env.VITE_API_BASE_URL || env.API_BASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');

  if (!rawBackend) {
    return new Response('OTLOBHA_BACKEND_URL is not configured', { status: 503 });
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${rawBackend}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.set('x-forwarded-host', incomingUrl.host);
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

  return fetch(targetUrl, {
    method: request.method,
    headers,
  });
}
