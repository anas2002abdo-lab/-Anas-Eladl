// Cloudflare Pages Function: proxies /api/* same-origin to the Otlobha backend
// (e.g. Cloud Run) when OTLOBHA_BACKEND_URL is configured in Pages settings.
export async function onRequest(context) {
  const { request, env } = context;
  const rawBackend = String(
    env.OTLOBHA_BACKEND_URL || env.VITE_API_BASE_URL || env.API_BASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');

  if (!rawBackend) {
    return new Response(
      JSON.stringify({
        error:
          'الخادم الخلفي غير مربوط بعد — أضف متغير OTLOBHA_BACKEND_URL في إعدادات Cloudflare Pages ثم أعد النشر.',
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${rawBackend}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.set('x-forwarded-host', incomingUrl.host);
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  const upstreamRes = await fetch(targetUrl, {
    method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: 'manual',
  });

  const respHeaders = new Headers(upstreamRes.headers);
  // Ensure Set-Cookie applies same-origin on pages.dev by stripping upstream Domain attribute if present
  const setCookies = typeof upstreamRes.headers.getSetCookie === 'function'
    ? upstreamRes.headers.getSetCookie()
    : [];
  if (setCookies.length > 0) {
    respHeaders.delete('set-cookie');
    for (const cookie of setCookies) {
      respHeaders.append(
        'set-cookie',
        cookie.replace(/;\s*Domain=[^;]+/gi, '')
      );
    }
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: respHeaders,
  });
}
