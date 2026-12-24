function normalizeBaseUrl(raw: unknown): string {
  const val = String(raw || '').trim().replace(/\/+$/, '');
  if (!val) return '';
  if (!/^https?:\/\//i.test(val)) return '';
  return val;
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const winVal = normalizeBaseUrl((window as unknown as { OTLOBHA_API_BASE_URL?: string }).OTLOBHA_API_BASE_URL);
    if (winVal) return winVal;
  }
  const envVal = normalizeBaseUrl((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL);
  return envVal;
}

export function apiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  if (!base) return path;
  return path.startsWith('/') ? `${base}${path}` : `${base}/${path}`;
}

export function wsUrl(pathAndQuery: string): string {
  const normalizedPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  const base = getApiBaseUrl();
  if (base) {
    try {
      const parsed = new URL(base);
      const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${parsed.host}${normalizedPath}`;
    } catch {
      // fall back to current origin below
    }
  }
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}${normalizedPath}`;
  }
  return normalizedPath;
}
