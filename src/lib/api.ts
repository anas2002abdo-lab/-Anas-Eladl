import { apiUrl } from './apiBase.ts';

let refreshInFlight: Promise<boolean> | null = null;

function shouldAttemptRefresh(url: string): boolean {
  const skipPrefixes = [
    '/api/auth/refresh',
    '/api/auth/logout',
    '/api/auth/admin/login',
    '/api/auth/merchant/login',
    '/api/auth/otp/verify',
    '/api/mobile/captain/login',
  ];
  return !skipPrefixes.some((p) => url.startsWith(p));
}

async function tryRefreshCookieSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(apiUrl('/api/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function parseResponseBody(res: Response): Promise<any> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

export function generateIdempotencyKey(prefix = 'web'): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    // fallback below
  }
  const rnd = Math.random().toString(16).slice(2, 10);
  const rnd2 = Math.random().toString(16).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rnd}${rnd2}`;
}

function resolveIdempotencyKey(body?: Record<string, unknown>, explicitKey?: string, prefix = 'web'): string {
  const fromExplicit = String(explicitKey || '').trim();
  if (fromExplicit) return fromExplicit;
  const fromBody = body && typeof body.idempotency_key === 'string' ? body.idempotency_key.trim() : '';
  if (fromBody) return fromBody;
  return generateIdempotencyKey(prefix);
}

async function request<T>(url: string, options?: RequestInit, retryOn401 = true): Promise<T> {
  const method = (options?.method || 'GET').toUpperCase();
  const extraHeaders = (options?.headers || {}) as Record<string, string>;
  const hasIdempotencyKey = Boolean(extraHeaders['Idempotency-Key'] || extraHeaders['idempotency-key']);
  // Safe network retry: GET up to 3 attempts; idempotent POST up to 2 attempts with the exact same key
  const maxNetworkAttempts = method === 'GET' ? 8 : hasIdempotencyKey ? 2 : 1;
  let res: Response | null = null;
  let lastNetworkErr: unknown = null;
  const isAuthEndpoint = url.startsWith('/api/auth/');
  const targetUrl = apiUrl(url);

  for (let attempt = 1; attempt <= maxNetworkAttempts; attempt++) {
    try {
      res = await fetch(targetUrl, {
        credentials: 'include',
        ...(isAuthEndpoint ? { cache: 'no-store' as RequestCache } : {}),
        ...options,
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(options?.headers || {}),
        },
      });
      // Cold start: server answers 503 + Retry-After while it loads
      // its data instead of hanging. Retry GETs with backoff so the
      // storefront fills in by itself once the server is ready.
      if (res.status === 503 && method === 'GET' && attempt < maxNetworkAttempts) {
        const retryAfterSec = Number(res.headers.get('retry-after') || 0);
        const waitMs = Math.min(5000, Math.max(1000, retryAfterSec * 1000 || attempt * 1000));
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      lastNetworkErr = null;
      break;
    } catch (err) {
      lastNetworkErr = err;
      if (attempt < maxNetworkAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 450));
      }
    }
  }

  if (!res) {
    throw new Error(
      lastNetworkErr instanceof Error && lastNetworkErr.message && lastNetworkErr.message !== 'Failed to fetch'
        ? lastNetworkErr.message
        : 'تعذر الاتصال بالخادم مؤقتًا — يرجى المحاولة مرة أخرى'
    );
  }

  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error('الخادم الخلفي غير متصل بهذه الاستضافة — يرجى ربط رابط السيرفر');
  }

  if (res.status === 401 && retryOn401 && shouldAttemptRefresh(url)) {
    const refreshed = await tryRefreshCookieSession();
    if (refreshed) {
      return request<T>(url, options, false);
    }
  }
  const data = await parseResponseBody(res);
  if (!res.ok) {
    throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالخادم');
  }
  return data as T;
}

export const api = {
  getBootstrapStatus: () => request<{ ok: boolean; super_admin_configured: boolean }>('/api/auth/bootstrap-status'),
  adminLogin: (email: string, password: string) =>
    request<{ ok: boolean; user: any; tokens?: { access_token: string; refresh_token: string; token_type: string; expires_in: number } }>(
      '/api/auth/admin/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }
    ),
  getMe: () => request<{ ok: boolean; authenticated: boolean; can_admin_edit_products?: boolean; user: any }>('/api/auth/me'),
  refreshSession: (refresh_token?: string) =>
    request<{ ok: boolean; user: any; tokens?: { access_token: string; refresh_token: string; token_type: string; expires_in: number } }>(
      '/api/auth/refresh',
      {
        method: 'POST',
        body: JSON.stringify(refresh_token ? { refresh_token } : {}),
      }
    ),
  logoutSession: () =>
    request<{ ok: boolean; revoked: boolean }>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getAccountDeletionInfo: () =>
    request<{
      ok: boolean;
      account_type: 'customer' | 'merchant' | 'captain';
      auth_provider?: 'google' | 'email' | 'phone';
      has_password: boolean;
      requires_password: boolean;
      supports_google_reauth?: boolean;
      verification_methods?: string[];
      can_delete: boolean;
      blockers: Array<{ code: string; count: number; message_ar: string }>;
      public_deletion_url: string;
      retention_policy?: {
        pending_verification_days: number;
        ip_and_reason_days: number;
        audit_record_days: number;
        financial_records_years: number;
      };
    }>('/api/account/deletion-info'),
  deleteMyAccount: (body: {
    password?: string;
    confirmation_text?: string;
    google_id_token?: string;
    reason?: string;
  }) =>
    request<{
      ok: boolean;
      status?: 'completed' | 'pending_external_cleanup';
      external_cleanup_pending?: boolean;
      message: string;
      reference_code: string;
      deleted_at: string;
    }>('/api/account/delete', {
      method: 'POST',
      body: JSON.stringify({
        confirm: true,
        ...body,
      }),
    }),
  getOverview: () => request<Record<string, number>>('/api/dashboard/overview'),
  getServices: () => request<any[]>('/api/services'),
  updateService: (key: string, body: Record<string, unknown>) =>
    request('/api/services/' + key, { method: 'PATCH', body: JSON.stringify(body) }),
  getZones: () => request<any[]>('/api/zones'),
  createZone: (body: Record<string, unknown>) =>
    request('/api/zones', { method: 'POST', body: JSON.stringify(body) }),
  updateZone: (id: string, body: Record<string, unknown>) =>
    request('/api/zones/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  getPricing: () => request<any[]>('/api/pricing'),
  updatePricing: (id: string, body: Record<string, unknown>) =>
    request('/api/pricing/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  getCommissions: () =>
    request<{
      settings: {
        captain_delivery_commission_pct: number;
        default_merchant_commission_pct: number;
        parcels_commission_pct: number;
        rides_commission_pct: number;
        travel_commission_pct: number;
        cargo_commission_pct: number;
        home_services_commission_pct: number;
        market_commission_pct: number;
        updated_by: string;
        updated_at: string;
      };
      merchants: Array<{
        id: string;
        business_name_ar: string;
        business_name_en: string;
        merchant_type: string;
        zone_name: string;
        commission_rate: number;
        verification_status: string;
        orders_count: number;
      }>;
    }>('/api/admin/commissions'),
  updateCommissions: (body: Record<string, unknown>) =>
    request<{ ok: boolean; settings: Record<string, unknown> }>('/api/admin/commissions', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  updateMerchantCommission: (merchantId: string, commission_rate: number) =>
    request<{ ok: boolean; merchant_id: string; commission_rate: number }>(
      `/api/admin/commissions/merchants/${encodeURIComponent(merchantId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ commission_rate }),
      }
    ),
  bulkUpdateMerchantsCommission: (merchant_type: string, commission_rate: number) =>
    request<{ ok: boolean; updated_count: number }>('/api/admin/commissions/merchants-bulk', {
      method: 'PATCH',
      body: JSON.stringify({ merchant_type, commission_rate }),
    }),
  simulatePrice: (body: Record<string, unknown>) =>
    request<any>('/api/pricing/simulate', { method: 'POST', body: JSON.stringify(body) }),
  getDispatchConfig: () => request<any>('/api/dispatch-config'),
  updateDispatchConfig: (body: Record<string, unknown>) =>
    request('/api/dispatch-config', { method: 'PUT', body: JSON.stringify(body) }),
  testDispatch: (body: Record<string, unknown>) =>
    request<any>('/api/dispatch/test', { method: 'POST', body: JSON.stringify(body) }),
  getCaptains: () => request<any[]>('/api/captains'),
  updateCaptainStatus: (id: string, body: Record<string, unknown>) =>
    request('/api/captains/' + id + '/status', { method: 'PATCH', body: JSON.stringify(body) }),
  updateCaptainCredentials: (id: string, body: { username?: string; password?: string }) =>
    request<{ ok: boolean; username: string }>('/api/captains/' + id + '/credentials', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteCaptain: (id: string) =>
    request<{ ok: boolean; id: string; deleted_name: string }>('/api/captains/' + encodeURIComponent(id), {
      method: 'DELETE',
    }),
  reviewCaptainDoc: (docId: string, body: Record<string, unknown>) =>
    request('/api/captain-docs/' + docId, { method: 'PATCH', body: JSON.stringify(body) }),
  getMerchants: (approvedOnly?: boolean) =>
    request<any[]>(`/api/merchants${approvedOnly ? '?approved_only=1' : ''}`),
  getMerchantDetail: (id: string) => request<any>('/api/merchants/' + encodeURIComponent(id)),
  updateMerchant: (id: string, body: Record<string, unknown>) =>
    request('/api/merchants/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteMerchant: (id: string) =>
    request<{ ok: boolean; id: string; deleted_business_name: string }>('/api/merchants/' + id, {
      method: 'DELETE',
    }),
  getOrders: (opts?: { merchantId?: string; scope?: 'merchant' }) => {
    const qs = new URLSearchParams();
    if (opts?.merchantId) qs.set('merchant_id', opts.merchantId);
    if (opts?.scope) qs.set('scope', opts.scope);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any[]>(`/api/orders${suffix}`);
  },
  deleteOrder: (id: string) =>
    request<{ ok: boolean; id: string; message?: string }>('/api/orders/' + encodeURIComponent(id), {
      method: 'DELETE',
    }),
  createOrder: (body: Record<string, unknown>, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey(body, idempotencyKey, 'ord');
    return request<{ id: string; order_number: string }>('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  },
  createOrderBundle: (body: Record<string, unknown>, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey(body, idempotencyKey, 'bnd');
    return request<{
      ok: boolean;
      id: string;
      order_number: string;
      store_count: number;
      order: any;
      orders: any[];
    }>('/api/orders/bundle', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  },
  merchantOrderAction: (id: string, body: Record<string, unknown>) =>
    request<any>('/api/orders/' + id + '/merchant-action', { method: 'PATCH', body: JSON.stringify(body) }),
  getCategories: (scope?: string) => request<any[]>(`/api/categories${scope ? `?scope=${scope}` : ''}`),
  createCategory: (body: Record<string, unknown>) =>
    request<{ id: string; created_count?: number; full_path_ar?: string }>('/api/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  importCategoriesExcel: (body: {
    paths?: string[];
    rows?: Array<{ path?: string; image_url?: string }>;
    scope?: 'merchant' | 'pharmacy' | 'market';
    merchant_id?: string | null;
  }) =>
    request<{ ok: boolean; processed_paths: number; created_count: number }>('/api/categories/import-excel', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCategory: (id: string, body: Record<string, unknown>) =>
    request('/api/categories/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteCategory: (id: string) => request('/api/categories/' + id, { method: 'DELETE' }),
  getProducts: (merchantId?: string) =>
    request<any[]>(`/api/products${merchantId ? `?merchant_id=${merchantId}` : ''}`),
  getProductsPaginated: (params?: {
    merchant_id?: string;
    category_id?: string;
    offers_only?: boolean;
    q?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    qs.set('paginated', '1');
    if (params?.merchant_id && params.merchant_id !== 'all') qs.set('merchant_id', params.merchant_id);
    if (params?.category_id && params.category_id !== 'all') qs.set('category_id', params.category_id);
    if (params?.offers_only) qs.set('offers_only', '1');
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    return request<{
      items: any[];
      total: number;
      page: number;
      limit: number;
      total_pages: number;
      has_more: boolean;
    }>(`/api/products?${qs.toString()}`);
  },
  createProduct: (body: Record<string, unknown>) =>
    request<{ id: string }>('/api/products', { method: 'POST', body: JSON.stringify(body) }),
  updateProduct: (id: string, body: Record<string, unknown>) =>
    request('/api/products/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  getCustomerAdminProductEditMeta: (id: string) =>
    request<{
      ok: boolean;
      product: Record<string, any>;
      categories: Array<{
        id: string;
        name_ar: string;
        full_path_ar: string;
        parent_id: string | null;
        is_offers_section: boolean;
      }>;
    }>('/api/storefront/admin/products/' + encodeURIComponent(id) + '/edit-meta'),
  updateProductAsCustomerAdmin: (id: string, body: Record<string, unknown>) =>
    request<{
      ok: boolean;
      is_offer: boolean;
      product: Record<string, any> | null;
      details: any;
    }>('/api/storefront/admin/products/' + encodeURIComponent(id), {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteProduct: (id: string) => request('/api/products/' + id, { method: 'DELETE' }),
  getMarket: () => request<any[]>('/api/market'),
  createMarketListing: (body: Record<string, unknown>) =>
    request<{ id: string }>('/api/market', { method: 'POST', body: JSON.stringify(body) }),
  updateMarketListing: (id: string, body: Record<string, unknown>) =>
    request('/api/market/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  deleteMarketListing: (id: string) => request('/api/market/' + id, { method: 'DELETE' }),
  moderateMarket: (id: string, body: Record<string, unknown>) =>
    request('/api/market/' + id + '/moderate', { method: 'PATCH', body: JSON.stringify(body) }),
  getFinance: () => request<any>('/api/finance/ledger'),
  adjustWallet: (body: Record<string, unknown>) =>
    request('/api/finance/wallet-adjust', { method: 'POST', body: JSON.stringify(body) }),
  updateSettlement: (id: string, body: Record<string, unknown>) =>
    request('/api/finance/settlements/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  getCoupons: () => request<any[]>('/api/coupons'),
  createCoupon: (body: Record<string, unknown>) =>
    request('/api/coupons', { method: 'POST', body: JSON.stringify(body) }),
  toggleCoupon: (id: string, is_active: boolean) =>
    request('/api/coupons/' + id, { method: 'PATCH', body: JSON.stringify({ is_active }) }),
  deleteCoupon: (id: string) =>
    request<{ ok: boolean; id: string; code: string }>('/api/coupons/' + encodeURIComponent(id), {
      method: 'DELETE',
    }),
  getComplaints: () => request<any[]>('/api/complaints'),
  updateComplaint: (id: string, body: Record<string, unknown>) =>
    request('/api/complaints/' + id, { method: 'PATCH', body: JSON.stringify(body) }),
  getRoles: () => request<any[]>('/api/roles'),
  getAdminDelegatableServices: () =>
    request<{
      ok: boolean;
      groups: import('../shared/types.ts').AdminServiceGroup[];
      services: import('../shared/types.ts').AdminDelegatableService[];
      defaults_by_role: Record<string, string[]>;
    }>('/api/admin/rbac/services'),
  getAdminUsers: () => request<import('../shared/types.ts').AdminUserDetail[]>('/api/admin/users'),
  createAdminUser: (body: {
    email: string;
    password?: string;
    full_name: string;
    role_code: string;
    permissions?: string[] | null;
    delegated_services?: string[] | null;
  }) =>
    request<{ ok: boolean; user: import('../shared/types.ts').AdminUserDetail }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAdminUser: (
    id: string,
    body: {
      full_name?: string;
      email?: string;
      password?: string;
      role_code?: string;
      permissions?: string[] | null;
      delegated_services?: string[] | null;
      is_active?: boolean;
    }
  ) =>
    request<{ ok: boolean; user: import('../shared/types.ts').AdminUserDetail }>(
      '/api/admin/users/' + encodeURIComponent(id),
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),
  deleteAdminUser: (id: string) =>
    request<{ ok: boolean; id: string; message?: string }>('/api/admin/users/' + encodeURIComponent(id), {
      method: 'DELETE',
    }),
  getAuditLogs: () => request<any[]>('/api/audit-logs'),
  getFinancialModel: () => request<any>('/api/financial-model'),
  updateFinancialModel: (body: Record<string, unknown>) =>
    request<any>('/api/financial-model', { method: 'PUT', body: JSON.stringify(body) }),
  getPaymentSettings: () => request<import('../shared/types.ts').PaymentSettings>('/api/payment-settings'),
  updatePaymentSettings: (body: Partial<import('../shared/types.ts').PaymentSettings>) =>
    request<{ ok: boolean; settings: import('../shared/types.ts').PaymentSettings }>('/api/payment-settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getCustomerBootstrap: () => request<any>('/api/mobile/customer/bootstrap'),
  getCustomerGuestBootstrap: () => request<any>('/api/mobile/customer/guest-bootstrap'),
  requestCustomerRegisterOtp: async (body: {
    full_name: string;
    email: string;
    phone?: string;
    password: string;
  }) => {
    try {
      const res = await request<{ ok: boolean; email: string; message?: string; expires_in_sec: number }>(
        '/api/mobile/customer/register/request-otp',
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      return { ...res, auth_flow: 'register_otp' as const };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('404') || msg.includes('غير موجود')) {
        const fallback = await request<{ ok: boolean; email: string; message?: string; expires_in_sec: number }>(
          '/api/auth/otp/request',
          {
            method: 'POST',
            body: JSON.stringify({ email: body.email, role: 'customer' }),
          }
        );
        return { ...fallback, auth_flow: 'legacy_otp' as const };
      }
      throw err;
    }
  },
  registerCustomer: async (body: {
    full_name: string;
    email: string;
    phone?: string;
    password: string;
    code: string;
    address_landmark?: string;
    default_zone_id?: string;
  }) => {
    try {
      return await request<{ ok: boolean; role: 'customer'; user: any; tokens?: any }>(
        '/api/mobile/customer/register',
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('404') || msg.includes('غير موجود')) {
        return request<{ ok: boolean; role: 'customer'; user: any; tokens?: any }>('/api/auth/otp/verify', {
          method: 'POST',
          body: JSON.stringify({
            email: body.email,
            code: body.code,
            role: 'customer',
            full_name: body.full_name,
            phone: body.phone,
            password: body.password,
          }),
        });
      }
      throw err;
    }
  },
  loginCustomer: (identifier: string, password: string) =>
    request<{ ok: boolean; role: 'customer'; user: any; tokens?: any }>('/api/mobile/customer/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),
  getAuthPublicConfig: () =>
    request<{ ok: boolean; google_web_client_id: string }>('/api/auth/public-config'),
  loginCustomerWithGoogle: (id_token: string) =>
    request<{ ok: boolean; role: 'customer'; is_new_user?: boolean; needs_profile_completion?: boolean; user: any; tokens?: any }>(
      '/api/mobile/customer/auth/google',
      {
        method: 'POST',
        body: JSON.stringify({ id_token }),
      }
    ),
  sendCustomerVerificationLink: (body: {
    full_name: string;
    email: string;
    phone?: string;
    password: string;
  }) =>
    request<{
      ok: boolean;
      email: string;
      already_verified?: boolean;
      message?: string;
      expires_in_sec?: number;
    }>('/api/mobile/customer/register/send-verification-link', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  checkCustomerEmailVerified: (email: string, password: string) =>
    request<{
      ok: boolean;
      verified: boolean;
      role?: 'customer';
      needs_profile_completion?: boolean;
      user?: any;
      tokens?: any;
      message?: string;
    }>('/api/mobile/customer/register/check-verified', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  sendCustomerPasswordResetLink: (email: string) =>
    request<{ ok: boolean; email: string; message?: string; expires_in_sec?: number }>(
      '/api/mobile/customer/forgot-password/send-link',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      }
    ),
  requestCustomerPasswordReset: (email: string) =>
    request<{ ok: boolean; email: string; message?: string; expires_in_sec: number }>(
      '/api/mobile/customer/forgot-password/request',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      }
    ),
  resetCustomerPassword: (email: string, code: string, new_password: string) =>
    request<{ ok: boolean; message?: string; role: 'customer'; user: any; tokens?: any }>(
      '/api/mobile/customer/forgot-password/reset',
      {
        method: 'POST',
        body: JSON.stringify({ email, code, new_password }),
      }
    ),
  updateCustomerProfile: (body: {
    full_name?: string;
    age?: number | null;
    country?: string;
    city?: string;
    phone?: string;
    secondary_phone?: string;
    address_landmark?: string;
    default_zone_id?: string;
    last_lat?: number;
    last_lng?: number;
    profile_completed?: boolean;
  }) =>
    request<{ ok: boolean; customer: any }>('/api/mobile/customer/me', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  requestRide: (body: Record<string, unknown>, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey(body, idempotencyKey, 'ride');
    return request<any>('/api/mobile/rides', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  },
  getParcels: () => request<any[]>('/api/mobile/parcels'),
  requestParcel: (body: Record<string, unknown>, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey(body, idempotencyKey, 'pkg');
    return request<any>('/api/mobile/parcels', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  },
  registerCaptainMobile: (body: Record<string, unknown>) =>
    request<any>('/api/mobile/captain/register', { method: 'POST', body: JSON.stringify(body) }),
  loginCaptainMobile: (username: string, password: string) =>
    request<{ captain: any }>('/api/mobile/captain/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  requestEmailOtp: (email: string, role: 'customer' | 'merchant') =>
    request<{
      ok: boolean;
      email: string;
      role: 'customer' | 'merchant';
      message?: string;
      expires_in_sec: number;
      delivery_channel: 'smtp' | 'sandbox';
      demo_otp?: string;
    }>('/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    }),
  verifyEmailOtp: (
    email: string,
    code: string,
    role: 'customer' | 'merchant',
    full_name?: string,
    phone?: string
  ) =>
    request<{ ok: boolean; role: 'customer' | 'merchant'; user: any }>('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ email, code, role, full_name, phone }),
    }),
  requestMerchantRegOtp: (email: string) =>
    request<{
      ok: boolean;
      email: string;
      message?: string;
      expires_in_sec: number;
      delivery_channel: 'smtp' | 'sandbox';
      demo_otp?: string;
    }>('/api/auth/merchant/register/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  verifyMerchantRegOtp: (email: string, code: string) =>
    request<{ ok: boolean; email: string; email_verification_token: string }>(
      '/api/auth/merchant/register/verify-otp',
      {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      }
    ),
  registerMerchant: (body: Record<string, unknown>) =>
    request<{ ok: boolean; merchant: any; message?: string }>('/api/auth/merchant/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  loginMerchant: (email: string, password: string) =>
    request<{ ok: boolean; role: 'merchant'; user: any }>('/api/auth/merchant/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  setCaptainAvailability: (id: string, availability_status: string) =>
    request('/api/mobile/captain/' + id + '/availability', {
      method: 'PATCH',
      body: JSON.stringify({ availability_status }),
    }),
  completeParcelWithOtp: (captainId: string, delivery_id: string, otp: string) =>
    request<any>('/api/mobile/captain/' + captainId + '/complete-parcel', {
      method: 'POST',
      body: JSON.stringify({ delivery_id, otp }),
    }),
  getFcmStatus: (probe?: boolean) =>
    request<{
      configured: boolean;
      source: string;
      project_id: string | null;
      registered_devices: {
        total: number;
        customer: number;
        captain: number;
        merchant?: number;
        admin?: number;
      };
      auth_probe?: { ok: boolean; code?: string; message?: string };
    }>(`/api/notifications/fcm-status${probe ? '?probe=1' : ''}`),
  getNotifications: (targetApp?: string) =>
    request<any[]>(`/api/notifications${targetApp ? `?target_app=${targetApp}` : ''}`),
  sendNotification: (body: Record<string, unknown>) =>
    request<{
      id: string;
      fcm_topic: string;
      audience_count: number;
      fcm_delivery?: {
        fcm_enabled: boolean;
        reason?: string;
        targeted_devices: number;
        sent_count: number;
        failed_count: number;
        deactivated_tokens: number;
        topic_sent?: boolean;
        topic_name?: string;
        topic_message_id?: string;
      };
    }>('/api/notifications', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteNotification: (id: string) =>
    request<{ ok: boolean; id: string; deleted: number; remaining: number; max_auto_keep: number }>(
      `/api/notifications/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  clearNotifications: (opts?: { targetApp?: string; keep?: number }) => {
    const params = new URLSearchParams();
    if (opts?.targetApp && opts.targetApp !== 'all_filter') params.set('target_app', opts.targetApp);
    if (opts?.keep !== undefined) params.set('keep', String(opts.keep));
    const qs = params.toString();
    return request<{
      ok: boolean;
      deleted: number;
      remaining: number;
      target_app: string;
      kept: number;
      max_auto_keep: number;
    }>(`/api/notifications${qs ? `?${qs}` : ''}`, { method: 'DELETE' });
  },
  getAdminTaskAssignees: (taskType: string) =>
    request<{
      ok: boolean;
      task_type: string;
      allowed_roles: string[];
      assignees: Array<{
        id: string;
        full_name: string;
        email: string;
        role_code: string;
        role_name_ar: string;
        is_active: number | boolean;
        push_devices_count: number;
        open_tasks_count: number;
      }>;
    }>(`/api/admin/tasks/assignees?task_type=${encodeURIComponent(taskType || 'general')}`),
  getAdminTasks: (params?: { status?: string; task_type?: string; assigned_to_id?: string; mine?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.task_type) qs.set('task_type', params.task_type);
    if (params?.assigned_to_id) qs.set('assigned_to_id', params.assigned_to_id);
    if (params?.mine) qs.set('mine', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      summary: {
        total: number;
        new_count: number;
        in_progress_count: number;
        delayed_count: number;
        completed_count: number;
      };
      tasks: any[];
    }>(`/api/admin/tasks${suffix}`);
  },
  getAdminTaskDetail: (id: string) =>
    request<{ ok: boolean; task: any; events: any[] }>(`/api/admin/tasks/${encodeURIComponent(id)}`),
  createAdminTask: (body: Record<string, unknown>, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey(body, idempotencyKey, 'admin_task');
    return request<{
      ok: boolean;
      task: any;
      fcm_delivery?: {
        fcm_enabled: boolean;
        targeted_devices: number;
        sent_count: number;
        topic_sent?: boolean;
        topic_name?: string;
      };
    }>('/api/admin/tasks', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  },
  updateAdminTask: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean; task: any }>(`/api/admin/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getMobileNotifications: (app: 'customer' | 'captain' | 'merchant' | 'admin', recipientId?: string) =>
    request<any[]>(`/api/mobile/notifications?app=${app}${recipientId ? `&recipient_id=${recipientId}` : ''}`),
  getWebPushPublicKey: () =>
    request<{ ok: boolean; public_key: string }>('/api/mobile/web-push/vapid-public-key'),
  subscribeWebPush: (subscription: unknown, deviceLabel?: string) =>
    request<{ ok: boolean; active_subscriptions: number }>('/api/mobile/web-push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription, device_label: deviceLabel }),
    }),
  unsubscribeWebPush: (endpoint: string) =>
    request<{ ok: boolean; deactivated: number }>('/api/mobile/web-push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),
  sendWebPushTest: () =>
    request<{ ok: boolean; web_push: { sent_count: number; targeted_subscriptions: number } | null }>(
      '/api/mobile/web-push/test',
      { method: 'POST', body: JSON.stringify({}) }
    ),
  markNotificationRead: (id: string) =>
    request('/api/mobile/notifications/' + id + '/read', { method: 'PATCH' }),
  markAllNotificationsRead: (opts?: { ids?: string[]; app?: 'customer' | 'captain' | 'merchant' | 'admin'; recipient_id?: string }) =>
    request<{ ok: boolean; updated: number }>('/api/mobile/notifications/read-all', {
      method: 'PATCH',
      body: JSON.stringify(opts || {}),
    }),
  validateCoupon: (code: string, subtotal: number, service_type: string) =>
    request<{ ok: boolean; code: string; discount_amount: number }>('/api/mobile/coupons/validate', {
      method: 'POST',
      body: JSON.stringify({ code, subtotal, service_type }),
    }),
  updateCaptainOrderStatus: (
    captainId: string,
    order_id: string,
    status: string,
    extra?: { delivery_proof_image_url?: string; store_section_id?: string; merchant_id?: string }
  ) =>
    request<{
      ok: boolean;
      all_stores_picked_up?: boolean;
      picked_up_count?: number;
      total_stores_count?: number;
      primary_order_id?: string;
      delivered_count?: number;
    }>('/api/mobile/captain/' + captainId + '/order-status', {
      method: 'PATCH',
      body: JSON.stringify({ order_id, status, ...(extra || {}) }),
    }),
  updateCaptainTripStatus: (captainId: string, trip_id: string, status: string) =>
    request<{
      ok: boolean;
      trip?: any;
      deleted?: boolean;
      fare?: number;
      fee_10pct?: number;
      penalty_10pct?: number;
      rating_prompt?: any;
    }>('/api/mobile/captain/' + captainId + '/trip-status', {
      method: 'PATCH',
      body: JSON.stringify({ trip_id, status }),
    }),
  getCaptainSettlements: (captainId: string) =>
    request<{ settlements: any[] }>('/api/mobile/captain/' + captainId + '/settlements'),
  requestCaptainSettlement: (captainId: string, amount: number, payout_method: string) =>
    request<{ id: string; status: string }>('/api/mobile/captain/' + captainId + '/settlement-request', {
      method: 'POST',
      body: JSON.stringify({ amount, payout_method }),
    }),
  getOrderChat: (orderId: string) =>
    request<{
      order: any;
      messages: any[];
      chat_locked?: boolean;
      chat_locked_for_me?: boolean;
      chat_lock_reason_ar?: string | null;
    }>('/api/orders/' + orderId + '/chat'),
  sendOrderChatMessage: (orderId: string, body: Record<string, unknown>) =>
    request<{ message: any; delivery_proof_image_url: string | null }>('/api/orders/' + orderId + '/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  voteOrderChatPoll: (orderId: string, msgId: string, option: string) =>
    request<{ ok: boolean; selected_option: string; message: any }>(
      '/api/orders/' + encodeURIComponent(orderId) + '/chat/' + encodeURIComponent(msgId) + '/vote',
      {
        method: 'POST',
        body: JSON.stringify({ option }),
      }
    ),
  getTrips: () => request<any[]>('/api/trips'),
  getNearbyCaptains: (lat: number, lng: number, vehicleType?: string) =>
    request<any[]>(
      `/api/mobile/captains/nearby?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}${
        vehicleType ? `&vehicle_type=${encodeURIComponent(vehicleType)}` : ''
      }`
    ),
  updateCaptainLocation: (captainId: string, lat: number, lng: number) =>
    request<{ ok: boolean; lat: number; lng: number; updated_at: string }>(
      '/api/mobile/captain/' + captainId + '/location',
      {
        method: 'PATCH',
        body: JSON.stringify({ lat, lng }),
      }
    ),
  getSavedCart: () => request<{ ok: boolean; items: any[] }>('/api/customer/cart', { cache: 'no-store' }),
  syncSavedCart: (items: any[]) =>
    request<any>('/api/customer/cart', { method: 'PUT', body: JSON.stringify({ items }) }),
  decideOrderQuote: (orderId: string, decision: 'approve' | 'reject', merchantId?: string) =>
    request<any>(`/api/orders/${encodeURIComponent(orderId)}/quote-decision`, {
      method: 'POST',
      body: JSON.stringify({ decision, merchant_id: merchantId || undefined }),
    }),
  getOrderTracking: (orderId: string) =>
    request<{
      tracking_mode?: 'eta_only' | 'admin_live';
      order: any;
      store_summary?: any;
      captain_assigned?: boolean;
      captain_info?: any;
      merchant_info?: {
        id: string | null;
        name: string | null;
        branch_name: string | null;
        zone_name: string | null;
        address_detail: string | null;
        full_address: string | null;
        phone: string | null;
        image_url: string | null;
      };
      support_phone?: string;
      eta_summary?: any;
      captain_gps?: any;
    }>('/api/orders/' + orderId + '/tracking'),
  getRideTracking: (tripId: string) =>
    request<{
      tracking_mode?: 'eta_only' | 'admin_live';
      trip: any;
      captain_info?: any;
      eta_summary?: any;
      captain_gps?: any;
    }>('/api/mobile/rides/' + tripId + '/tracking'),
  getRideChat: (tripId: string) =>
    request<{ trip: any; messages: any[] }>('/api/rides/' + tripId + '/chat'),
  sendRideChatMessage: (tripId: string, body: Record<string, unknown>) =>
    request<{ message: any }>('/api/rides/' + tripId + '/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateTripFare: (
    tripId: string,
    body: { final_fare: number; updated_by_role: 'customer' | 'captain' | 'admin'; updated_by_name: string }
  ) =>
    request<{ ok: boolean; final_fare: number; fee_10pct: number; trip: any; message: any }>(
      '/api/trips/' + tripId + '/fare',
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),
  updateTripCaptain: (tripId: string, preferred_captain_id: string | null) =>
    request<{ ok: boolean; preferred_captain_id: string | null; preferred_captain_name: string | null; trip: any }>(
      '/api/trips/' + tripId + '/captain',
      {
        method: 'PATCH',
        body: JSON.stringify({ preferred_captain_id }),
      }
    ),
  finishTrip: (
    tripId: string,
    body: { actor_role: 'customer' | 'captain' | 'admin'; actor_name: string; captain_id?: string | null }
  ) =>
    request<{
      ok: boolean;
      deleted: boolean;
      fare: number;
      fee_10pct: number;
      captain_id: string | null;
      rating_prompt: any;
    }>('/api/trips/' + tripId + '/finish', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  cancelTrip: (
    tripId: string,
    body: { actor_role: 'customer' | 'captain' | 'admin'; actor_name: string; captain_id?: string | null; reason?: string }
  ) =>
    request<{
      ok: boolean;
      deleted: boolean;
      fare: number;
      penalty_10pct: number;
      cancelled_by: string;
    }>('/api/trips/' + tripId + '/cancel', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getRatings: (params?: { captain_id?: string; status?: string; ref_type?: string }) => {
    const qs = new URLSearchParams();
    if (params?.captain_id) qs.set('captain_id', params.captain_id);
    if (params?.status) qs.set('status', params.status);
    if (params?.ref_type) qs.set('ref_type', params.ref_type);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any[]>(`/api/ratings${suffix}`);
  },
  getPendingRatings: (customerName?: string) =>
    request<any[]>(
      `/api/mobile/ratings/pending${customerName ? `?customer_name=${encodeURIComponent(customerName)}` : ''}`
    ),
  submitRating: (body: {
    rating_id?: string;
    captain_id?: string;
    customer_name?: string;
    customer_phone?: string;
    ref_type?: 'trip' | 'order' | 'parcel';
    ref_id?: string;
    ref_number?: string;
    final_amount?: number;
    rating: number;
    comment?: string;
  }) =>
    request<{ ok: boolean; rating: any; captain_rating_avg: number }>('/api/ratings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAdminCustomers: () => request<any[]>('/api/admin/customers'),
  getAdminCustomersPaginated: (params?: {
    q?: string;
    filter?: 'all' | 'active' | 'registered';
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    qs.set('paginated', '1');
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    return request<{
      items: any[];
      total: number;
      page: number;
      limit: number;
      total_pages: number;
      has_more: boolean;
      stats: { total_customers: number; registered_count: number; active_users_count: number };
    }>(`/api/admin/customers?${qs.toString()}`);
  },
  getAdminCustomerDetail: (id: string) => request<any>('/api/admin/customers/' + encodeURIComponent(id)),
  adminUpdateOrder: (orderId: string, body: Record<string, unknown>) =>
    request<{ ok: boolean; order: any }>('/api/admin/orders/' + encodeURIComponent(orderId), {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  updateCustomerLocation: (body: {
    customer_id?: string;
    email?: string;
    phone?: string;
    full_name?: string;
    lat: number;
    lng: number;
    address_landmark?: string;
    default_zone_id?: string;
  }) =>
    request<{ ok: boolean; updated: boolean; lat: number; lng: number }>('/api/mobile/customer/location', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  importProductsExcel: (body: {
    merchant_id: string;
    rows: Array<{
      product_code?: string;
      name_ar: string;
      price: number | string;
      category_name?: string;
      image_url?: string;
    }>;
  }) =>
    request<{
      ok: boolean;
      created: number;
      updated: number;
      skipped: number;
      categories_created: number;
      errors: string[];
    }>('/api/products/import-excel', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getInvoiceDesign: () => request<any>('/api/invoice-design'),
  updateInvoiceDesign: (body: Record<string, unknown>) =>
    request<{ ok: boolean; config: any }>('/api/invoice-design', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getMerchantOrderInvoice: (orderId: string, merchantId?: string) =>
    request<any>(
      `/api/merchant/orders/${encodeURIComponent(orderId)}/invoice${
        merchantId ? `?merchant_id=${encodeURIComponent(merchantId)}` : ''
      }`
    ),
  issueMerchantOrderInvoice: (
    orderId: string,
    body?: { printed_via?: string; merchant_id?: string }
  ) =>
    request<any>(`/api/merchant/orders/${encodeURIComponent(orderId)}/invoice/issue`, {
      method: 'POST',
      body: JSON.stringify(body || { printed_via: 'thermal_85mm' }),
    }),
  getPosInvoices: (captainId?: string) =>
    request<any[]>(`/api/pos/invoices${captainId ? `?captain_id=${encodeURIComponent(captainId)}` : ''}`),
  createPosInvoice: (body: {
    captain_id: string;
    order_id?: string | null;
    customer_name?: string;
    customer_phone?: string;
    items: Array<{
      product_id?: string;
      product_code: string;
      name_ar: string;
      category_name?: string;
      unit_price: number;
      qty: number;
    }>;
    delivery_fee?: number;
    discount_amount?: number;
    payment_method?: string;
    printed_via?: 'bluetooth' | 'thermal_iframe' | 'saved_only';
  }) =>
    request<{ ok: boolean; invoice: any }>('/api/pos/invoices', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getSupportTickets: (params?: { customer_email?: string; customer_id?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.customer_email) qs.set('customer_email', params.customer_email);
    if (params?.customer_id) qs.set('customer_id', params.customer_id);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any[]>(`/api/support/tickets${suffix}`);
  },
  createSupportTicket: (body: {
    customer_id?: string;
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    subject: string;
    category?: string;
    message_text: string;
  }) =>
    request<{ ok: boolean; ticket: any; messages: any[] }>('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getSupportMessages: (ticketId: string) =>
    request<{ ticket: any; messages: any[] }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/messages`),
  sendSupportMessage: (
    ticketId: string,
    body: { sender_role: 'customer' | 'admin'; sender_name: string; message_text: string }
  ) =>
    request<{ ok: boolean; message: any; ticket: any }>(
      `/api/support/tickets/${encodeURIComponent(ticketId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  updateSupportTicketStatus: (ticketId: string, status: 'open' | 'in_progress' | 'resolved' | 'closed') =>
    request<{ ok: boolean; ticket: any }>(`/api/support/tickets/${encodeURIComponent(ticketId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // =========================================================================
  // Storefront, Multi-Store Comparison & Smart Assistant APIs
  // =========================================================================
  getStorefrontHome: (params?: {
    filter?: string;
    main_category_id?: string;
    category_id?: string;
    merchant_id?: string;
    brand?: string;
    page?: number;
    limit?: number;
    shuffle_seed?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.filter) qs.set('filter', params.filter);
    if (params?.main_category_id) qs.set('main_category_id', params.main_category_id);
    if (params?.category_id) qs.set('category_id', params.category_id);
    if (params?.merchant_id) qs.set('merchant_id', params.merchant_id);
    if (params?.brand) qs.set('brand', params.brand);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.shuffle_seed) qs.set('shuffle_seed', params.shuffle_seed);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      banners: any[];
      main_categories?: import('../shared/types').PlatformMainCategory[];
      linked_categories?: import('../shared/types').MainCategoryInternalNode[];
      categories: any[];
      products: any[];
      brands: string[];
      shuffle_seed?: string;
      pagination: { page: number; limit: number; total: number; has_more: boolean };
    }>(`/api/storefront/home${suffix}`);
  },
  searchStorefront: (params?: {
    q?: string;
    merchant_id?: string;
    category_id?: string;
    brand?: string;
    min_price?: string | number;
    max_price?: string | number;
    sort?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.merchant_id) qs.set('merchant_id', params.merchant_id);
    if (params?.category_id) qs.set('category_id', params.category_id);
    if (params?.brand) qs.set('brand', params.brand);
    if (params?.min_price !== undefined && params?.min_price !== '') qs.set('min_price', String(params.min_price));
    if (params?.max_price !== undefined && params?.max_price !== '') qs.set('max_price', String(params.max_price));
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      query: string;
      stores?: Array<{
        id: string;
        business_name_ar: string;
        name_ar?: string;
        branch_name?: string;
        description_ar?: string;
        image_url?: string;
        cover_image_url?: string;
        merchant_type?: string;
        is_open: boolean;
        is_open_now?: boolean;
        rating_avg: number;
        rating_count: number;
        followers_count?: number;
        working_hours?: string;
        zone_name?: string;
        products_count: number;
        offers_count?: number;
      }>;
      items: any[];
      top_offers: any[];
      trending_queries: string[];
      facets: { brands: string[]; stores: Array<{ id: string; business_name_ar: string; products_count: number }> };
    }>(`/api/storefront/search${suffix}`);
  },
  getStorefrontProductDetails: (productId: string) =>
    request<any>(`/api/storefront/products/${encodeURIComponent(productId)}/details`),
  getOfferProducts: (params?: { q?: string; page?: number; limit?: number }) => {
    const qs = new URLSearchParams({
      paginated: '1',
      approved_only: '1',
      offers_only: '1',
      page: String(params?.page || 1),
      limit: String(params?.limit || 35),
    });
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    return request<{ items: any[]; total: number; has_more: boolean }>(`/api/products?${qs.toString()}`, {
      cache: 'no-store',
    });
  },
  askStorefrontAssistant: async (
    message: string,
    history?: Array<{ role: 'user' | 'assistant'; text: string }>
  ) => {
    type AssistantResp = {
      reply_ar: string;
      suggested_products: any[];
      quick_prompts: string[];
      suggested_service?:
        | ''
        | 'stores'
        | 'pharmacy'
        | 'recipes'
        | 'rides'
        | 'parcels'
        | 'cargo_move'
        | 'home_services'
        | 'travel'
        | 'market'
        | 'free_order'
        | 'offers'
        | 'wallet'
        | 'orders'
        | 'support';
    };
    const body = JSON.stringify({ message, history: history || [] });
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25_000);
      try {
        return await request<AssistantResp>('/api/storefront/assistant', {
          method: 'POST',
          cache: 'no-store',
          body,
          signal: controller.signal,
        });
      } catch (err: any) {
        lastErr =
          err?.name === 'AbortError'
            ? new Error('استغرق المساعد الذكي وقتًا أطول من المعتاد. يرجى إعادة المحاولة.')
            : err;
        const msg = String((lastErr as Error)?.message || '');
        const isTransient =
          attempt === 1 &&
          (msg.includes('ضغط') ||
            msg.includes('تعذر الاتصال') ||
            msg.includes('مؤقت') ||
            msg.includes('وقتًا أطول') ||
            msg.includes('Failed to fetch'));
        if (!isTransient) throw lastErr;
        await new Promise((r) => setTimeout(r, 500));
      } finally {
        clearTimeout(timeoutId);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('تعذر الاتصال بالمساعد الذكي حاليًا.');
  },

  // =========================================================================
  // Merchant Master Catalog Matching, Linking & Savings Deals
  // =========================================================================
  matchMasterCatalog: (body: {
    name_ar?: string;
    name_en?: string;
    brand?: string;
    barcode?: string;
    size_label?: string;
    category_id?: string;
  }) =>
    request<{
      match_status: 'exact' | 'possible' | 'none';
      exact_match: any | null;
      candidates: any[];
      parsed_size: any | null;
      size_conflict_warning?: string | null;
    }>('/api/merchant/master-catalog/match', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  linkMerchantMasterListing: (body: Record<string, unknown>) =>
    request<{ ok: boolean; listing: any; updated_existing: boolean }>('/api/merchant/master-catalog/link-listing', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  requestNewMasterProduct: (body: Record<string, unknown>) =>
    request<{ ok: boolean; request: any; match_preview: any }>('/api/merchant/master-catalog/request-new', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getMerchantMatchingRequests: (merchantId?: string) =>
    request<any[]>(
      `/api/merchant/master-catalog/my-requests${merchantId ? `?merchant_id=${encodeURIComponent(merchantId)}` : ''}`
    ),
  previewMerchantExcelMasterCatalog: (body: {
    rows: Array<Record<string, unknown>>;
    default_category_path?: string;
  }) =>
    request<{
      summary: {
        total_rows: number;
        valid_rows: number;
        skipped_empty_rows: number;
        matched_existing_count: number;
        matched_possible_count: number;
        new_products_count: number;
        images_completed_from_master: number;
        categories_completed_from_master: number;
        products_enriched_count: number;
        categories_count: number;
        new_categories_count: number;
      };
      categories_breakdown: Array<{
        category_path: string;
        display_label: string;
        count: number;
        matched_count: number;
        new_count: number;
        images_completed_count: number;
        is_new_category: boolean;
      }>;
      rows: Array<{
        row_index: number;
        product_name_ar: string;
        product_name_en: string;
        brand: string;
        size_label: string;
        barcode: string;
        description: string;
        image_url: string;
        image_source: 'excel' | 'master_catalog' | 'none';
        category_path: string;
        category_display: string;
        category_id: string | null;
        category_source: 'excel' | 'master_catalog' | 'default';
        is_new_category: boolean;
        proposed_price: number;
        proposed_sale_price: number | null;
        proposed_stock: number;
        merchant_sku: string;
        match_status: 'existing' | 'possible' | 'not_found';
        confidence_score: number;
        suggested_master_id: string | null;
        suggested_master_name: string | null;
        suggested_master_size: string | null;
        suggested_master_image: string | null;
        suggested_master_category: string | null;
        enriched_from_master: boolean;
        enriched_fields: string[];
        size_conflict_warning: string | null;
      }>;
    }>('/api/merchant/master-catalog/excel-preview', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  submitMerchantExcelMasterCatalog: (body: {
    merchant_id?: string;
    file_name?: string;
    batch_id?: string;
    default_category_path?: string;
    rows: Array<Record<string, unknown>>;
  }) =>
    request<{
      ok: boolean;
      batch_id: string;
      file_name: string;
      submitted_count: number;
      skipped_count: number;
      matched_in_master_count: number;
      images_completed_from_master: number;
      categories_completed_from_master: number;
      categories_breakdown: Array<{
        category_path: string;
        display_label: string;
        count: number;
        matched_count: number;
        new_count: number;
        images_completed_count: number;
        is_new_category: boolean;
      }>;
      request_ids: string[];
    }>('/api/merchant/master-catalog/excel-submit', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getProductDeals: (params?: { merchant_id?: string; product_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.merchant_id) qs.set('merchant_id', params.merchant_id);
    if (params?.product_id) qs.set('product_id', params.product_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any[]>(`/api/deals${suffix}`);
  },
  createProductDeal: (body: Record<string, unknown>) =>
    request<{ ok: boolean; id: string }>('/api/deals', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteProductDeal: (id: string) =>
    request<{ ok: boolean }>(`/api/deals/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // =========================================================================
  // Super Admin Master Catalog & Storefront Banners APIs
  // =========================================================================
  getAdminMasterProducts: (params?: { q?: string; status?: string; page?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      items: any[];
      total: number;
      page: number;
      limit: number;
      stats: {
        approved_masters: number;
        pending_requests: number;
        linked_listings: number;
        multi_store_masters: number;
      };
    }>(`/api/admin/master-products${suffix}`);
  },
  getAdminMasterProductListings: (masterId: string) =>
    request<{ master: any; listings: any[]; attributes: any[] }>(
      `/api/admin/master-products/${encodeURIComponent(masterId)}/listings`
    ),
  createAdminMasterProduct: (body: Record<string, unknown>) =>
    request<{ ok: boolean; master: any }>('/api/admin/master-products', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAdminMasterProduct: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean; master: any }>(`/api/admin/master-products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteAdminMasterProduct: (id: string) =>
    request<{ ok: boolean; message: string }>(`/api/admin/master-products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  deleteAllAdminMasterProducts: () =>
    request<{ ok: boolean; message: string }>('/api/admin/master-products/all', {
      method: 'DELETE',
    }),
  getAdminMasterDuplicates: () => request<any[]>('/api/admin/master-products/duplicates'),
  mergeAdminMasterProducts: (body: { source_master_id: string; target_master_id: string; reason?: string }) =>
    request<{ ok: boolean; moved_listings: number; deduplicated_listings: number }>(
      '/api/admin/master-products/merge',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  unlinkMasterListing: (listing_id: string, reason?: string) =>
    request<{ ok: boolean }>('/api/admin/master-products/unlink-listing', {
      method: 'POST',
      body: JSON.stringify({ listing_id, reason }),
    }),
  relinkMasterListing: (listing_id: string, target_master_id: string, reason?: string) =>
    request<{ ok: boolean }>('/api/admin/master-products/relink-listing', {
      method: 'POST',
      body: JSON.stringify({ listing_id, target_master_id, reason }),
    }),
  getAdminMatchingRequests: (status = 'pending') =>
    request<any[]>(`/api/admin/matching-requests?status=${encodeURIComponent(status)}`),
  updateAdminMatchingRequest: (
    requestId: string,
    body: {
      product_name_ar?: string;
      product_name_en?: string;
      brand?: string;
      category_id?: string | null;
      category_path?: string;
      barcode?: string | null;
      size_label?: string;
      image_url?: string;
      description?: string;
      proposed_price?: number;
      proposed_stock?: number;
      is_weighted?: boolean;
      weight_step?: number;
      weight_unit?: string;
    }
  ) =>
    request<{ ok: boolean; request: any }>(
      `/api/admin/matching-requests/${encodeURIComponent(requestId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),
  reviewAdminMatchingRequest: (
    requestId: string,
    body: {
      decision: 'approve_smart' | 'approve_new' | 'link_existing' | 'reject';
      target_master_id?: string | null;
      auto_create_listing?: boolean;
      admin_note?: string;
    }
  ) =>
    request<{ ok: boolean; request: any; master?: any; listing?: any }>(
      `/api/admin/matching-requests/${encodeURIComponent(requestId)}/review`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  bulkReviewAdminMatchingRequests: (body: {
    request_ids?: string[];
    batch_id?: string;
    merchant_id?: string;
    category_path?: string;
    decision: 'approve_smart' | 'approve_new' | 'link_existing' | 'reject';
    admin_note?: string;
  }) =>
    request<{
      ok: boolean;
      processed_count: number;
      approved_new_count: number;
      linked_existing_count: number;
      rejected_count: number;
      categories_created_count: number;
      error_count: number;
      errors: Array<{ id: string; error: string }>;
    }>('/api/admin/matching-requests/bulk-review', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getMasterCatalogAudit: () => request<any[]>('/api/admin/master-catalog/audit'),
  getAdminStorefrontBanners: () => request<any[]>('/api/admin/storefront-banners'),
  createAdminStorefrontBanner: (body: Record<string, unknown>) =>
    request<{ ok: boolean; id: string }>('/api/admin/storefront-banners', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAdminStorefrontBanner: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/admin/storefront-banners/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteAdminStorefrontBanner: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/storefront-banners/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  exportAllAdminMasterProducts: () =>
    request<{ items: any[]; total: number }>('/api/admin/master-products/export-all'),
  compareMasterProductsExcel: (rows: Array<Record<string, unknown>>) =>
    request<{
      summary: {
        total_rows: number;
        existing_count: number;
        not_found_count: number;
        possible_count: number;
        duplicate_in_file_count: number;
      };
      existing: any[];
      not_found: any[];
      possible: any[];
      all_rows: any[];
    }>('/api/admin/master-products/excel-compare', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),
  importMasterProductsExcel: (body: {
    rows: Array<Record<string, unknown>>;
    default_category_id?: string;
    merchant_id?: string;
    publish_to_store?: boolean;
    skip_existing?: boolean;
    update_missing_fields?: boolean;
  }) =>
    request<{
      ok: boolean;
      created_count: number;
      skipped_existing_count: number;
      updated_existing_count: number;
      store_products_created?: number;
      store_products_updated?: number;
      categories_created_count?: number;
      merchant_id?: string | null;
      error_count: number;
      errors: Array<{ row_index: number; name_ar: string; error: string }>;
      created_ids: string[];
    }>('/api/admin/master-products/excel-import', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // =========================================================================
  // Otlobha Rides System APIs (Uber/Careem-grade OpenStreetMap + OSRM + Dispatch)
  // =========================================================================
  getRidesMapConfig: () => request<any>('/api/rides/map-config'),
  searchRidePlaces: (q: string, near?: { lat: number; lng: number }) => {
    const qs = new URLSearchParams({ q });
    if (near) {
      qs.set('lat', String(near.lat));
      qs.set('lng', String(near.lng));
    }
    return request<{ items: any[]; attribution: string }>(`/api/rides/geo/search?${qs.toString()}`);
  },
  rideLandmarks: () => request<{ items: any[]; total: number }>('/api/rides/geo/landmarks'),
  reverseGeocodeRide: (lat: number, lng: number) =>
    request<{ display_name: string; short_name: string; city: string; country: string; attribution: string }>(
      `/api/rides/geo/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`
    ),
  estimateRide: (body: {
    pickup_lat: number;
    pickup_lng: number;
    dropoff_lat?: number | null;
    dropoff_lng?: number | null;
    dropoff_address?: string;
    stops?: Array<{ address: string; lat: number; lng: number }>;
    zone_id?: string;
  }) =>
    request<any>('/api/rides/estimate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  requestRideV2: (body: {
    vehicle_type: string;
    pickup_address: string;
    dropoff_address: string;
    pickup_lat: number;
    pickup_lng: number;
    dropoff_lat?: number | null;
    dropoff_lng?: number | null;
    stops?: Array<{ address: string; lat: number; lng: number }>;
    payment_method?: 'cash' | 'online';
    customer_name?: string;
    customer_phone?: string;
    idempotency_key?: string;
  }, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey(body as Record<string, unknown>, idempotencyKey, 'ride2');
    return request<any>('/api/rides/request', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  },
  getMyRides: () => request<{ active_trip: any | null; trips: any[] }>('/api/rides/my', { cache: 'no-store' }),
  getRideDetails: (tripId: string) =>
    request<{ trip: any }>(`/api/rides/${encodeURIComponent(tripId)}`, { cache: 'no-store' }),
  getCaptainRideOffers: (captainId?: string) =>
    request<{ offers: any[]; active_trip?: any | null }>(
      `/api/rides/captain/offers${captainId ? `?captain_id=${encodeURIComponent(captainId)}` : ''}`,
      { cache: 'no-store' }
    ),
  acceptRideOffer: (offerId: string) =>
    request<any>(`/api/rides/offers/${encodeURIComponent(offerId)}/accept`, { method: 'POST', body: JSON.stringify({}) }),
  rejectRideOffer: (offerId: string) =>
    request<any>(`/api/rides/offers/${encodeURIComponent(offerId)}/reject`, { method: 'POST', body: JSON.stringify({}) }),
  markRideArrived: (tripId: string, coords?: { lat: number; lng: number }) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/arrived`, {
      method: 'POST',
      body: JSON.stringify(coords || {}),
    }),
  startRideWithOtp: (tripId: string, otp: string) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/start`, {
      method: 'POST',
      body: JSON.stringify({ otp }),
    }),
  updateRideLocation: (tripId: string, body: { lat: number; lng: number; heading?: number; speed_kmh?: number }) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/location`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  completeRideV2: (tripId: string, body?: { waiting_minutes?: number }) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/complete`, { method: 'POST', body: JSON.stringify(body || {}) }),
  cancelRideV2: (tripId: string, reason?: string) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  rateRideV2: (tripId: string, rating: number, comment: string) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/rate`, {
      method: 'POST',
      body: JSON.stringify({ rating, comment }),
    }),
  reportRideDispute: (tripId: string, category: string, description: string) =>
    request<any>(`/api/rides/${encodeURIComponent(tripId)}/dispute`, {
      method: 'POST',
      body: JSON.stringify({ category, description }),
    }),
  getCaptainRideEarnings: (captainId?: string) =>
    request<any>(
      `/api/rides/captain/earnings${captainId ? `?captain_id=${encodeURIComponent(captainId)}` : ''}`,
      { cache: 'no-store' }
    ),
  setCaptainRideAvailability: (body: { availability_status: 'available' | 'offline'; captain_id?: string; lat?: number; lng?: number }) =>
    request<any>('/api/rides/captain/availability', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  // Admin Rides Management APIs
  getAdminRidesDashboard: () => request<any>('/api/admin/rides/dashboard', { cache: 'no-store' }),
  getAdminRidesLiveMap: () => request<any>('/api/admin/rides/live-map', { cache: 'no-store' }),
  getAdminRidesTrips: (params?: { q?: string; status?: string; vehicle_type?: string; date_from?: string; date_to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    if (params?.vehicle_type) qs.set('vehicle_type', params.vehicle_type);
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ trips: any[]; total: number }>(`/api/admin/rides/trips${suffix}`, { cache: 'no-store' });
  },
  getAdminRideVehicleTypes: () => request<{ vehicle_types: any[] }>('/api/admin/rides/vehicle-types'),
  createAdminRideVehicleType: (body: Record<string, unknown>) =>
    request<any>('/api/admin/rides/vehicle-types', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminRideVehicleType: (code: string, body: Record<string, unknown>) =>
    request<any>(`/api/admin/rides/vehicle-types/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAdminRideFareSettings: () => request<{ settings: any[]; history: any[] }>('/api/admin/rides/fare-settings'),
  updateAdminRideFareSetting: (vehicleType: string, body: Record<string, unknown>) =>
    request<any>(`/api/admin/rides/fare-settings/${encodeURIComponent(vehicleType)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getAdminRideDispatchConfig: () => request<{ config: any }>('/api/admin/rides/dispatch-config'),
  updateAdminRideDispatchConfig: (body: Record<string, unknown>) =>
    request<any>('/api/admin/rides/dispatch-config', { method: 'PUT', body: JSON.stringify(body) }),
  getAdminRideDisputes: () => request<{ disputes: any[] }>('/api/admin/rides/disputes'),
  updateAdminRideDispute: (id: string, body: { status: string; admin_decision: string }) =>
    request<any>(`/api/admin/rides/disputes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAdminRideFinancialReport: (params?: { date_from?: string; date_to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any>(`/api/admin/rides/reports/financial${suffix}`, { cache: 'no-store' });
  },

  // =========================================================================
  // Independent Store Pages, Store & Product Reviews, Follows & Admin Moderation
  // =========================================================================
  getStorePage: (merchantId: string) =>
    request<any>(`/api/stores/${encodeURIComponent(merchantId)}`, { cache: 'no-store' }),
  getStoreProducts: (
    merchantId: string,
    params?: {
      category_id?: string;
      offers_only?: boolean;
      q?: string;
      sort?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params?.category_id) qs.set('category_id', params.category_id);
    if (params?.offers_only) qs.set('offers_only', '1');
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ products: any[]; pagination: { page: number; limit: number; total: number; total_pages: number; has_more: boolean } }>(
      `/api/stores/${encodeURIComponent(merchantId)}/products${suffix}`,
      { cache: 'no-store' }
    );
  },
  getStoreReviews: (merchantId: string, params?: { sort?: 'newest' | 'highest' | 'lowest'; page?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ summary: any; reviews: any[]; pagination: any }>(
      `/api/stores/${encodeURIComponent(merchantId)}/reviews${suffix}`,
      { cache: 'no-store' }
    );
  },
  submitStoreReview: (merchantId: string, body: { order_id: string; rating: number; comment?: string }) =>
    request<any>(`/api/stores/${encodeURIComponent(merchantId)}/reviews`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateStoreReview: (merchantId: string, reviewId: string, body: { rating: number; comment?: string }) =>
    request<any>(`/api/stores/${encodeURIComponent(merchantId)}/reviews/${encodeURIComponent(reviewId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getProductReviews: (productId: string, params?: { sort?: 'newest' | 'highest'; page?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ summary: any; reviews: any[]; can_review: boolean; eligible_orders: any[]; pagination: any }>(
      `/api/products/${encodeURIComponent(productId)}/reviews${suffix}`,
      { cache: 'no-store' }
    );
  },
  submitProductReview: (
    productId: string,
    body: { order_id: string; rating: number; comment?: string; image_urls?: string[] }
  ) =>
    request<any>(`/api/products/${encodeURIComponent(productId)}/reviews`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reportReview: (body: { review_type: 'store' | 'product'; review_id: string; reason: string; details?: string }) =>
    request<any>('/api/reviews/report', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  followStore: (
    merchantId: string,
    prefs?: {
      notify_new_offers?: boolean;
      notify_discounts?: boolean;
      notify_new_products?: boolean;
      notify_back_in_stock?: boolean;
    }
  ) =>
    request<any>(`/api/stores/${encodeURIComponent(merchantId)}/follow`, {
      method: 'POST',
      body: JSON.stringify(prefs || {}),
    }),
  unfollowStore: (merchantId: string) =>
    request<any>(`/api/stores/${encodeURIComponent(merchantId)}/follow`, {
      method: 'DELETE',
    }),
  updateStoreFollowPreferences: (
    merchantId: string,
    prefs: {
      notify_new_offers: boolean;
      notify_discounts: boolean;
      notify_new_products: boolean;
      notify_back_in_stock: boolean;
    }
  ) =>
    request<any>(`/api/stores/${encodeURIComponent(merchantId)}/follow/preferences`, {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    }),
  getFollowedStores: () => request<{ stores: any[]; products_and_offers: any[] }>('/api/customer/followed-stores', { cache: 'no-store' }),

  // Admin Store Reviews & Moderation APIs
  getAdminStoreReviewsOverview: () =>
    request<{
      kpis: {
        visible_store_reviews: number;
        hidden_store_reviews: number;
        overall_store_avg: number;
        visible_product_reviews: number;
        hidden_product_reviews: number;
        open_reports_count: number;
        total_store_follows: number;
      };
      settings: {
        edit_window_hours: number;
        notification_cooldown_minutes: number;
        max_daily_store_notifications: number;
      };
      stores: any[];
      top_rated_stores: any[];
      lowest_rated_stores: any[];
    }>('/api/admin/store-reviews/overview', { cache: 'no-store' }),
  getAdminStoreReviews: (params?: {
    type?: 'all' | 'store' | 'product';
    merchant_id?: string;
    status?: 'all' | 'visible' | 'hidden';
    reported_only?: boolean;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.type) qs.set('type', params.type);
    if (params?.merchant_id) qs.set('merchant_id', params.merchant_id);
    if (params?.status) qs.set('status', params.status);
    if (params?.reported_only) qs.set('reported_only', '1');
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ reviews: any[] }>(`/api/admin/store-reviews${suffix}`, { cache: 'no-store' });
  },
  moderateAdminReview: (type: 'store' | 'product', id: string, body: { status: 'visible' | 'hidden'; reason?: string }) =>
    request<any>(`/api/admin/store-reviews/${encodeURIComponent(type)}/${encodeURIComponent(id)}/moderate`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAdminReviewReports: (status: 'open' | 'resolved' | 'dismissed' | 'all' = 'open') =>
    request<{ reports: any[] }>(`/api/admin/review-reports?status=${encodeURIComponent(status)}`, { cache: 'no-store' }),
  updateAdminReviewReport: (id: string, body: { status: 'resolved' | 'dismissed'; hide_review?: boolean; hide_reason?: string }) =>
    request<any>(`/api/admin/review-reports/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  updateAdminStoreReviewsSettings: (body: {
    edit_window_hours?: number;
    notification_cooldown_minutes?: number;
    max_daily_store_notifications?: number;
  }) =>
    request<{ ok: boolean; settings: any }>('/api/admin/store-reviews/settings', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  // =========================================================================
  // Merchant Self-Onboarding, Admin Review, Activity Workspace & Team RBAC
  // =========================================================================
  getMerchantOnboardingConfig: () =>
    request<{ activities: any[]; statuses: Record<string, any>; staff_roles: any[]; zones: any[] }>(
      '/api/merchant-onboarding/config',
      { cache: 'no-store' }
    ),
  createMerchantOnboardingDraft: (body: Record<string, unknown>) =>
    request<{ ok: boolean; application_number: string; applicant_secret: string; application: any }>(
      '/api/merchant-onboarding/drafts',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  getMerchantOnboardingApplication: (appNumber: string, secret?: string) =>
    request<{ ok: boolean; application: any }>(
      `/api/merchant-onboarding/applications/${encodeURIComponent(appNumber)}`,
      {
        cache: 'no-store',
        headers: secret ? { 'X-Application-Secret': secret } : undefined,
      }
    ),
  updateMerchantOnboardingApplication: (appNumber: string, body: Record<string, unknown>, secret?: string) =>
    request<{ ok: boolean; application: any }>(
      `/api/merchant-onboarding/applications/${encodeURIComponent(appNumber)}`,
      {
        method: 'PATCH',
        headers: secret ? { 'X-Application-Secret': secret } : undefined,
        body: JSON.stringify(body),
      }
    ),
  uploadMerchantOnboardingDocument: (
    appNumber: string,
    body: { doc_type: string; doc_label_ar?: string; file_name?: string; data_url: string },
    secret?: string
  ) =>
    request<{ ok: boolean; document: any }>(
      `/api/merchant-onboarding/applications/${encodeURIComponent(appNumber)}/documents`,
      {
        method: 'POST',
        headers: secret ? { 'X-Application-Secret': secret } : undefined,
        body: JSON.stringify(body),
      }
    ),
  deleteMerchantOnboardingDocument: (appNumber: string, docId: string, secret?: string) =>
    request<{ ok: boolean }>(
      `/api/merchant-onboarding/applications/${encodeURIComponent(appNumber)}/documents/${encodeURIComponent(docId)}`,
      {
        method: 'DELETE',
        headers: secret ? { 'X-Application-Secret': secret } : undefined,
      }
    ),
  getMerchantOnboardingDocument: (docId: string, secret?: string) =>
    request<{ ok: boolean; document: any }>(
      `/api/merchant-onboarding/documents/${encodeURIComponent(docId)}`,
      {
        cache: 'no-store',
        headers: secret ? { 'X-Application-Secret': secret } : undefined,
      }
    ),
  submitMerchantOnboardingApplication: (appNumber: string, secret?: string) =>
    request<{ ok: boolean; message: string; application: any }>(
      `/api/merchant-onboarding/applications/${encodeURIComponent(appNumber)}/submit`,
      {
        method: 'POST',
        headers: secret ? { 'X-Application-Secret': secret } : undefined,
      }
    ),
  checkMerchantOnboardingStatus: (body: { application_number: string; phone?: string; email?: string }) =>
    request<{ ok: boolean; application: any }>('/api/merchant-onboarding/status', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Admin Onboarding Review Queue
  getAdminOnboardingApplications: (params?: { status?: string; activity_category?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.activity_category) qs.set('activity_category', params.activity_category);
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ ok: boolean; counts: Record<string, number>; applications: any[] }>(
      `/api/admin/merchant-onboarding/applications${suffix}`,
      { cache: 'no-store' }
    );
  },
  decideAdminOnboardingApplication: (
    id: string,
    body: {
      action: 'approve' | 'request_completion' | 'reject';
      review_note?: string;
      rejection_reason?: string;
      requested_changes?: string[];
      commission_rate?: number;
      link_existing_merchant_id?: string;
    }
  ) =>
    request<{
      ok: boolean;
      mode?: 'linked_existing' | 'created_new';
      linked_merchant_id?: string;
      merchant?: any;
      message: string;
      application: any;
    }>(`/api/admin/merchant-onboarding/applications/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Merchant Activity Workspace, Restaurant Menu & Staff RBAC
  getMerchantWorkspaceProfile: (merchantId?: string) => {
    const qs = merchantId ? `?merchant_id=${encodeURIComponent(merchantId)}` : '';
    return request<{
      ok: boolean;
      merchant: any;
      activity_profile: any;
      staff_roles_catalog: any[];
      staff: any[];
      stats: Record<string, number>;
    }>(`/api/merchant/workspace/profile${qs}`, { cache: 'no-store' });
  },
  getMerchantMenuItems: (merchantId?: string) => {
    const qs = merchantId ? `?merchant_id=${encodeURIComponent(merchantId)}` : '';
    return request<{ ok: boolean; items: any[] }>(`/api/merchant/menu-items${qs}`, { cache: 'no-store' });
  },
  createMerchantMenuItem: (body: Record<string, unknown>) =>
    request<{ ok: boolean; item: any }>('/api/merchant/menu-items', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateMerchantMenuItem: (productId: string, body: Record<string, unknown>) =>
    request<{ ok: boolean; item: any }>(`/api/merchant/menu-items/${encodeURIComponent(productId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getMerchantStaff: (merchantId?: string) => {
    const qs = merchantId ? `?merchant_id=${encodeURIComponent(merchantId)}` : '';
    return request<{ ok: boolean; roles_catalog: any[]; staff: any[] }>(`/api/merchant/staff${qs}`, {
      cache: 'no-store',
    });
  },
  addMerchantStaffMember: (body: {
    merchant_id?: string;
    full_name: string;
    email?: string;
    phone?: string;
    password?: string;
    staff_role: string;
  }) =>
    request<{ ok: boolean; member: any }>('/api/merchant/staff', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateMerchantStaffMember: (
    staffId: string,
    body: { full_name?: string; phone?: string; staff_role?: string; is_active?: boolean }
  ) =>
    request<{ ok: boolean; member: any }>(`/api/merchant/staff/${encodeURIComponent(staffId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteMerchantStaffMember: (staffId: string) =>
    request<{ ok: boolean }>(`/api/merchant/staff/${encodeURIComponent(staffId)}`, {
      method: 'DELETE',
    }),
  getMerchantDedicatedCaptains: (merchantId?: string) => {
    const qs = merchantId ? `?merchant_id=${encodeURIComponent(merchantId)}` : '';
    return request<{
      ok: boolean;
      can_manage: boolean;
      merchant_id: string;
      dedicated_captains_only: boolean;
      dedicated_captain_ids: string[];
      stale_captain_ids_removed?: string[];
      captains: Array<{
        id: string;
        full_name: string;
        phone: string;
        vehicle_type: string;
        vehicle_model: string;
        plate_number: string;
        verification_status: string;
        availability_status: string;
        rating_avg: number;
        completed_count: number;
        zone_name: string;
        avatar_url: string;
        is_dedicated: boolean;
        is_store_compatible: boolean;
        compatibility_reason: string | null;
      }>;
    }>(`/api/merchant/dedicated-captains${qs}`, { cache: 'no-store' });
  },
  updateMerchantDedicatedCaptains: (body: {
    merchant_id?: string;
    captain_ids: string[];
    dedicated_captains_only: boolean;
  }) =>
    request<{
      ok: boolean;
      can_manage: boolean;
      merchant_id: string;
      dedicated_captains_only: boolean;
      dedicated_captain_ids: string[];
      removed_stale_ids?: string[];
      merchant: any;
    }>('/api/merchant/dedicated-captains', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // =========================================================================
  // Smart Recipes & Shop-by-Ingredients System APIs
  // =========================================================================
  getRecipes: (params?: { q?: string; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    const qstr = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ recipes: import('../shared/types').RecipeSummary[]; categories: string[] }>(
      `/api/recipes${qstr}`,
      { cache: 'no-store' }
    );
  },
  getRecipeDetail: (id: string) =>
    request<{ recipe: import('../shared/types').RecipeDetail }>(
      `/api/recipes/${encodeURIComponent(id)}`,
      { cache: 'no-store' }
    ),
  adminGetRecipes: () =>
    request<{ recipes: import('../shared/types').RecipeSummary[] }>('/api/admin/recipes', { cache: 'no-store' }),
  adminGetRecipeDetail: (id: string) =>
    request<{ recipe: import('../shared/types').RecipeDetail }>(
      `/api/admin/recipes/${encodeURIComponent(id)}`,
      { cache: 'no-store' }
    ),
  adminCreateRecipe: (body: import('../shared/types').RecipeUpsertPayload) =>
    request<{ ok: boolean; recipe: import('../shared/types').RecipeDetail }>('/api/admin/recipes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  adminUpdateRecipe: (id: string, body: import('../shared/types').RecipeUpsertPayload) =>
    request<{ ok: boolean; recipe: import('../shared/types').RecipeDetail }>(
      `/api/admin/recipes/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),
  adminToggleRecipe: (id: string, is_active: boolean) =>
    request<{ ok: boolean; id: string; is_active: boolean }>(
      `/api/admin/recipes/${encodeURIComponent(id)}/toggle`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_active }),
      }
    ),
  adminDeleteRecipe: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/admin/recipes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  adminSearchRecipeProducts: (q: string, merchantId?: string) => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (merchantId) qs.set('merchant_id', merchantId);
    return request<{ products: import('../shared/types').RecipeLinkedProduct[] }>(
      `/api/admin/recipes/catalog/search?${qs.toString()}`,
      { cache: 'no-store' }
    );
  },

  // =========================================================================
  // Platform Main Categories & Store Internal Categories System APIs
  // =========================================================================
  getMainCategories: () =>
    request<{ main_categories: import('../shared/types').PlatformMainCategory[] }>(
      '/api/main-categories',
      { cache: 'no-store' }
    ),
  exploreMainCategory: (
    mainCategoryId: string,
    params?: {
      merchant_id?: string | null;
      internal_category_id?: string | null;
      q?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params?.merchant_id) qs.set('merchant_id', params.merchant_id);
    if (params?.internal_category_id) qs.set('internal_category_id', params.internal_category_id);
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<import('../shared/types').MainCategoryExploreResponse>(
      `/api/main-categories/${encodeURIComponent(mainCategoryId)}/explore${suffix}`,
      { cache: 'no-store' }
    );
  },
  adminGetMainCategories: () =>
    request<{
      main_categories: import('../shared/types').PlatformMainCategory[];
      merchants?: Array<{
        id: string;
        business_name_ar: string;
        merchant_type?: string;
        image_url?: string;
        is_open_now?: boolean;
      }>;
      summary: {
        total_main_categories: number;
        active_main_categories: number;
        total_products: number;
        assigned_products: number;
        unassigned_in_general: number;
        total_merchants: number;
        total_internal_categories: number;
      };
    }>('/api/admin/main-categories', { cache: 'no-store' }),
  adminCreateMainCategory: (body: {
    name_ar: string;
    name_en?: string;
    description_ar?: string;
    icon_key?: string;
    image_url?: string;
    accent_color?: string;
    sort_order?: number;
    is_active?: boolean;
  }) =>
    request<{ ok: boolean; main_category: import('../shared/types').PlatformMainCategory }>(
      '/api/admin/main-categories',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  adminUpdateMainCategory: (
    id: string,
    body: Partial<{
      name_ar: string;
      name_en: string;
      description_ar: string;
      icon_key: string;
      image_url: string;
      accent_color: string;
      sort_order: number;
      is_active: boolean;
    }>
  ) =>
    request<{ ok: boolean; main_category: import('../shared/types').PlatformMainCategory }>(
      `/api/admin/main-categories/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),
  adminReorderMainCategories: (ordered_ids: string[]) =>
    request<{ ok: boolean; updated_count: number }>('/api/admin/main-categories/reorder', {
      method: 'POST',
      body: JSON.stringify({ ordered_ids }),
    }),
  adminDeleteMainCategory: (id: string) =>
    request<{ ok: boolean; id: string }>(
      `/api/admin/main-categories/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  adminGetMainCategoryLinks: (id: string) =>
    request<{
      main_category: import('../shared/types').PlatformMainCategory;
      merchant_links: Array<{
        id: string;
        main_category_id: string;
        merchant_id: string;
        include_all_categories: boolean;
        sort_order: number;
        merchant_name: string;
        merchant_image: string;
        merchant_is_open: boolean;
      }>;
      internal_links: Array<{
        id: string;
        main_category_id: string;
        merchant_id: string;
        internal_category_id: string;
        include_descendants: boolean;
        link_type: 'include' | 'exclude';
        category_name_ar: string;
        category_full_path_ar: string;
        category_level: number;
        merchant_name: string;
      }>;
      product_links: Array<{
        product_id: string;
        name_ar: string;
        image_url: string;
        merchant_id: string;
        merchant_name: string;
        category_id: string;
        category_name: string;
        base_price: number;
        sale_price: number | null;
      }>;
      resolved_merchants_count: number;
      resolved_products_count: number;
    }>(`/api/admin/main-categories/${encodeURIComponent(id)}/links`, { cache: 'no-store' }),
  adminGetMerchantInternalCategories: (merchantId: string, mainCategoryId?: string) => {
    const qs = mainCategoryId ? `?main_category_id=${encodeURIComponent(mainCategoryId)}` : '';
    return request<{
      merchant: { id: string; business_name_ar: string; products_count: number };
      existing_link: { include_all_categories: boolean; sort_order: number } | null;
      categories: Array<{
        id: string;
        parent_id: string | null;
        level: number;
        name_ar: string;
        full_path_ar: string;
        products_count: number;
        children_count: number;
        is_linked_to_main: boolean;
        is_excluded_from_main: boolean;
        is_merchant_owned?: boolean;
      }>;
      merchant_only_count?: number;
      all_categories?: Array<{
        id: string;
        parent_id: string | null;
        level: number;
        name_ar: string;
        full_path_ar: string;
        products_count: number;
        children_count: number;
        is_linked_to_main: boolean;
        is_excluded_from_main: boolean;
        is_merchant_owned?: boolean;
      }>;
    }>(`/api/admin/main-categories/merchants/${encodeURIComponent(merchantId)}/internal-categories${qs}`, {
      cache: 'no-store',
    });
  },
  adminLinkMerchantToMainCategory: (
    mainCategoryId: string,
    body: {
      merchant_id: string;
      include_all_categories?: boolean;
      internal_category_ids?: string[];
      include_descendants?: boolean;
      sort_order?: number;
    }
  ) =>
    request<{ ok: boolean; id: string; linked_internal_categories_count?: number }>(
      `/api/admin/main-categories/${encodeURIComponent(mainCategoryId)}/merchant-links`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
  adminUnlinkMerchantFromMainCategory: (mainCategoryId: string, merchantId: string) =>
    request<{ ok: boolean }>(
      `/api/admin/main-categories/${encodeURIComponent(mainCategoryId)}/merchant-links/${encodeURIComponent(merchantId)}`,
      { method: 'DELETE' }
    ),
  adminLinkInternalCategoryToMainCategory: (
    mainCategoryId: string,
    body: {
      internal_category_id: string;
      merchant_id?: string;
      include_descendants?: boolean;
      link_type?: 'include' | 'exclude';
    }
  ) =>
    request<{ ok: boolean; id: string }>(
      `/api/admin/main-categories/${encodeURIComponent(mainCategoryId)}/category-links`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
  adminUnlinkInternalCategoryFromMainCategory: (mainCategoryId: string, linkId: string) =>
    request<{ ok: boolean }>(
      `/api/admin/main-categories/${encodeURIComponent(mainCategoryId)}/category-links/${encodeURIComponent(linkId)}`,
      { method: 'DELETE' }
    ),
  adminUpdateMainCategoryProductLinks: (
    mainCategoryId: string,
    body: { product_ids?: string[]; product_id?: string; action?: 'add' | 'remove' }
  ) =>
    request<{ ok: boolean; action: string; count: number }>(
      `/api/admin/main-categories/${encodeURIComponent(mainCategoryId)}/product-links`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
  adminSearchMainCategoryProducts: (params?: {
    q?: string;
    merchant_id?: string;
    category_id?: string;
    unassigned_only?: boolean;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params?.merchant_id) qs.set('merchant_id', params.merchant_id);
    if (params?.category_id) qs.set('category_id', params.category_id);
    if (params?.unassigned_only) qs.set('unassigned_only', '1');
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      products: Array<{
        id: string;
        name_ar: string;
        image_url: string;
        merchant_id: string;
        merchant_name: string;
        category_id: string;
        category_name: string;
        base_price: number;
        sale_price: number | null;
        direct_main_category_ids: string[];
        resolved_main_category_ids: string[];
        in_general_only: boolean;
      }>;
      total: number;
    }>(`/api/admin/main-categories/catalog/products${suffix}`, { cache: 'no-store' });
  },
  adminSetProductMainCategories: (productId: string, main_category_ids: string[]) =>
    request<{ ok: boolean; product_id: string; main_category_ids: string[] }>(
      `/api/admin/products/${encodeURIComponent(productId)}/main-categories`,
      { method: 'PUT', body: JSON.stringify({ main_category_ids }) }
    ),

  // =========================================================================
  // Otlobha Parcels & "انقل أشيائك" Cargo Moving APIs
  // =========================================================================
  getCargoMoves: (status?: string) =>
    request<{ items: any[] }>(
      `/api/cargo-moves${status ? `?status=${encodeURIComponent(status)}` : ''}`,
      { cache: 'no-store' }
    ),
  estimateCargoMove: (body: Record<string, unknown>) =>
    request<any>('/api/cargo-moves/estimate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  recommendCargoVehicle: (body: Record<string, unknown>) =>
    request<any>('/api/cargo-moves/recommend-vehicle', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createCargoMove: (body: Record<string, unknown>) =>
    request<{ ok: boolean; cargo_move: any }>('/api/cargo-moves', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': resolveIdempotencyKey(body, undefined, 'cargo') },
    }),
  getCargoMoveDetail: (id: string) =>
    request<{ ok: boolean; cargo_move: any }>(`/api/cargo-moves/${encodeURIComponent(id)}`, {
      cache: 'no-store',
    }),
  confirmCargoMoveDelivery: (id: string) =>
    request<{ ok: boolean; cargo_move: any }>(
      `/api/cargo-moves/${encodeURIComponent(id)}/confirm-delivery`,
      { method: 'POST', body: JSON.stringify({}) }
    ),
  getCargoSettings: () => request<{ settings: any }>('/api/cargo-moves/settings', { cache: 'no-store' }),
  saveCargoSettings: (settings: any) =>
    request<{ ok: boolean; settings: any }>('/api/cargo-moves/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  assignCargoMove: (
    id: string,
    body: { captain_id?: string; final_vehicle?: string; final_total?: number; admin_notes?: string }
  ) =>
    request<{ ok: boolean; cargo_move: any }>(`/api/cargo-moves/${encodeURIComponent(id)}/assign`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  updateCargoMoveStatus: (id: string, body: { status: string; delivery_otp?: string }) =>
    request<{ ok: boolean; cargo_move: any }>(`/api/cargo-moves/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  cancelCargoMove: (id: string, reason?: string) =>
    request<{ ok: boolean; cargo_move: any }>(`/api/cargo-moves/${encodeURIComponent(id)}/cancel`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    }),

  // =========================================================================
  // Otlobha Home Services («اطلبها خدمات» + «صنايعي / مقدم خدمة») Admin APIs
  // =========================================================================
  getAdminHomeServiceCategories: () =>
    request<{ categories: any[] }>('/api/admin/home-services/categories', { cache: 'no-store' }),
  createAdminHomeServiceCategory: (body: {
    name_ar: string;
    name_en?: string;
    slug?: string;
    icon_key?: string;
    description_ar?: string;
    sort_order?: number;
  }) =>
    request<{ ok: boolean; category: any }>('/api/admin/home-services/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAdminHomeServiceCategory: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/admin/home-services/categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAdminServiceProviders: (params?: { status?: string; category_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.category_id) qs.set('category_id', params.category_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ providers: any[] }>(`/api/admin/home-services/providers${suffix}`, { cache: 'no-store' });
  },
  reviewAdminServiceProvider: (
    id: string,
    body: { approval_status: 'approved' | 'rejected' | 'suspended' | 'pending_review'; rejection_reason?: string; admin_notes?: string }
  ) =>
    request<{ ok: boolean; provider: any }>(`/api/admin/home-services/providers/${encodeURIComponent(id)}/review`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getHomeServiceRequests: (params?: { status?: string; category_id?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.category_id) qs.set('category_id', params.category_id);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ requests: any[] }>(`/api/home-services/requests${suffix}`, { cache: 'no-store' });
  },
  assignHomeServiceRequest: (
    id: string,
    body: { provider_id?: string; status?: string; admin_notes?: string }
  ) =>
    request<{ ok: boolean; request: any }>(`/api/admin/home-services/requests/${encodeURIComponent(id)}/assign`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  getProviderSupportThreads: () =>
    request<{ ok: boolean; threads: any[] }>('/api/admin/home-services/provider-support/threads', { cache: 'no-store' }),
  getProviderSupportMessages: (providerId: string) =>
    request<{ ok: boolean; provider: any; messages: any[] }>(
      `/api/admin/home-services/provider-support/${encodeURIComponent(providerId)}/messages`, { cache: 'no-store' }),
  sendProviderSupportMessage: (providerId: string, body: string) =>
    request<{ ok: boolean; message: any }>(
      `/api/admin/home-services/provider-support/${encodeURIComponent(providerId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      }),

  // Services catalog (sections + the 135 services) admin control
  getAdminHomeServicesCatalogSections: () =>
    request<{ sections: any[] }>('/api/admin/home-services/catalog/sections', { cache: 'no-store' }),
  createAdminHomeServicesCatalogSection: (body: {
    name_ar: string;
    name_en?: string;
    icon_key?: string;
    sort_order?: number;
    is_active?: boolean;
  }) =>
    request<{ ok: boolean; section: any }>('/api/admin/home-services/catalog/sections', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAdminHomeServicesCatalogSection: (
    id: string,
    body: { name_ar?: string; name_en?: string; icon_key?: string; sort_order?: number; is_active?: boolean }
  ) =>
    request<{ ok: boolean; section?: any }>(
      `/api/admin/home-services/catalog/sections/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(body) }
    ),
  getAdminHomeServicesCatalogServices: () =>
    request<{ services: any[] }>('/api/admin/home-services/catalog/services', { cache: 'no-store' }),
  createAdminHomeServicesCatalogService: (body: {
    name_ar: string;
    section_id: string;
    category_id?: string;
    icon_key?: string;
    sort_order?: number;
    is_active?: boolean;
    warranty_allowed?: boolean;
  }) =>
    request<{ ok: boolean; service: any }>('/api/admin/home-services/catalog/services', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAdminHomeServicesCatalogService: (
    id: string,
    body: {
      name_ar?: string;
      section_id?: string;
      category_id?: string;
      icon_key?: string;
      sort_order?: number;
      is_active?: boolean;
      warranty_allowed?: boolean;
    }
  ) =>
    request<{ ok: boolean; service?: any }>(
      `/api/admin/home-services/catalog/services/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(body) }
    ),

  // Provider contract: editing creates a new version that applies only to
  // providers who register afterwards.
  getAdminHomeServicesContract: () =>
    request<{ version: string; text: string }>('/api/admin/home-services/contract', { cache: 'no-store' }),
  updateAdminHomeServicesContract: (text: string) =>
    request<{ ok: boolean; version: string; text: string }>('/api/admin/home-services/contract', {
      method: 'PUT',
      body: JSON.stringify({ text }),
    }),

  // Intercity Travel Bookings («حجز للسفر» - Private & Public)
  getTravelSettings: () =>
    request<{
      ok: boolean;
      commission_rate: number;
      captain_share_pct: number;
      cancel_before_departure_hours: number;
      max_seats_per_booking: number;
    }>('/api/travel-settings', { cache: 'no-store' }),
  updateAdminTravelSettings: (commission_rate: number, reason?: string) =>
    request<{
      ok: boolean;
      commission_rate: number;
      captain_share_pct: number;
      message?: string;
    }>('/api/admin/travel-settings', {
      method: 'PUT',
      body: JSON.stringify({ commission_rate, reason }),
    }),
  getTravelTrips: (params?: { travel_type?: 'private' | 'public'; from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.travel_type) qs.set('travel_type', params.travel_type);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      max_seats_per_booking?: number;
      cancel_before_departure_hours?: number;
      platform_commission_rate?: number;
      travel_trips: any[];
    }>(`/api/travel-trips${suffix}`, { cache: 'no-store' });
  },
  publishTravelTrip: (body: {
    travel_type: 'private' | 'public';
    from_city: string;
    to_city: string;
    pickup_location: string;
    departure_time: string;
    departure_at?: string;
    duration_minutes?: number;
    price: number;
    total_seats: number;
    car_model?: string;
    notes?: string;
  }) =>
    request<any>('/api/captain/travel-trips', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getCaptainTravelTrips: () =>
    request<{
      ok: boolean;
      platform_commission_rate?: number;
      permissions?: {
        can_publish_private_travel: boolean;
        can_publish_public_travel: boolean;
      };
      travel_trips: any[];
    }>('/api/captain/travel-trips', { cache: 'no-store' }),
  updateCaptainTravelTripStatus: (id: string, status: 'active' | 'completed' | 'cancelled' | 'ended') =>
    request<any>(`/api/captain/travel-trips/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  removeCaptainTravelBooking: (tripId: string, bookingId: string, reason?: string) =>
    request<{ ok: boolean; booking_id: string; restored_seats: number; message?: string }>(
      `/api/captain/travel-trips/${encodeURIComponent(tripId)}/bookings/${encodeURIComponent(bookingId)}/remove`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
  bookTravelTrip: (
    id: string,
    payload:
      | number
      | {
          seats_booked: number;
          payment_method?: 'cash' | 'instapay' | 'vodafone_cash';
          payment_proof_image_url?: string;
        }
  ) => {
    const body =
      typeof payload === 'number'
        ? { seats_booked: payload, payment_method: 'cash' }
        : {
            seats_booked: payload.seats_booked,
            payment_method: payload.payment_method || 'cash',
            payment_proof_image_url: payload.payment_proof_image_url || '',
          };
    return request<any>(`/api/travel-trips/${encodeURIComponent(id)}/book`, {
      method: 'POST',
      headers: { 'Idempotency-Key': resolveIdempotencyKey(body as Record<string, unknown>, undefined, 'trv') },
      body: JSON.stringify(body),
    });
  },
  getCustomerTravelBookings: () =>
    request<{ ok: boolean; cancel_before_departure_hours?: number; bookings: any[] }>('/api/customer/travel-bookings', {
      cache: 'no-store',
    }),
  cancelCustomerTravelBooking: (bookingId: string, reason?: string) =>
    request<{ ok: boolean; booking_id: string; restored_seats: number; message?: string }>(
      `/api/customer/travel-bookings/${encodeURIComponent(bookingId)}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
  getCustomerTravelTicketLink: (bookingId: string) =>
    request<{
      ok: boolean;
      ticket_number: string;
      download_url: string;
      view_url: string;
      html_attachment_url: string;
      expires_at: string;
    }>(`/api/customer/travel-bookings/${encodeURIComponent(bookingId)}/ticket-link`, {
      cache: 'no-store',
    }),
  updateCaptainTravelPermissions: (
    captainId: string,
    body: { can_publish_private_travel: boolean; can_publish_public_travel: boolean }
  ) =>
    request<any>(`/api/admin/captains/${encodeURIComponent(captainId)}/travel-permissions`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAdminCaptainWallets: () =>
    request<{
      captains: Array<Record<string, any>>;
      summary: {
        total_captains: number;
        zero_balance_count: number;
        pending_topups_total: number;
        total_wallet_balance: number;
      };
      payment_settings: Record<string, any>;
    }>('/api/admin/captain-wallets', { cache: 'no-store' }),
  getAdminCaptainWalletDetail: (captainId: string) =>
    request<{
      captain: Record<string, any>;
      wallet: Record<string, any>;
      balance: number;
      is_blocked_zero_balance: boolean;
      messages: Array<Record<string, any>>;
      transactions: Array<Record<string, any>>;
      payment_settings: Record<string, any>;
    }>(`/api/admin/captain-wallets/${encodeURIComponent(captainId)}`, { cache: 'no-store' }),
  sendAdminCaptainWalletChat: (captainId: string, message_text: string) =>
    request<{ ok: boolean; message: Record<string, any> }>(
      `/api/admin/captain-wallets/${encodeURIComponent(captainId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ message_text }),
      }
    ),
  creditAdminCaptainWallet: (
    captainId: string,
    body: {
      amount: number;
      direction?: 'credit' | 'debit';
      payment_method?: 'vodafone_cash' | 'instapay' | 'admin';
      note_ar?: string;
      chat_message_id?: string | null;
    }
  ) =>
    request<any>(`/api/admin/captain-wallets/${encodeURIComponent(captainId)}/credit`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  rejectAdminCaptainWalletTopup: (captainId: string, msgId: string, reason: string) =>
    request<any>(
      `/api/admin/captain-wallets/${encodeURIComponent(captainId)}/chat/${encodeURIComponent(msgId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
  getCaptainWallet: (captainId: string) =>
    request<{
      captain_id: string;
      captain_name: string;
      availability_status: string;
      wallet: Record<string, any>;
      balance: number;
      is_blocked_zero_balance: boolean;
      zero_balance_message_ar: string;
      payment_settings: {
        vodafone_cash_enabled?: boolean;
        vodafone_cash_number?: string;
        vodafone_cash_instructions_ar?: string;
        instapay_enabled?: boolean;
        instapay_link?: string;
        instapay_qr_image_url?: string;
        instapay_instructions_ar?: string;
      };
      unread_chat_count: number;
      pending_topups_count: number;
      transactions: Array<Record<string, any>>;
    }>(`/api/mobile/captain/${encodeURIComponent(captainId)}/wallet`, { cache: 'no-store' }),
  getCaptainWalletChat: (captainId: string) =>
    request<{
      captain_id: string;
      captain_name: string;
      balance: number;
      is_blocked_zero_balance: boolean;
      payment_settings: {
        vodafone_cash_enabled?: boolean;
        vodafone_cash_number?: string;
        vodafone_cash_instructions_ar?: string;
        instapay_enabled?: boolean;
        instapay_link?: string;
        instapay_qr_image_url?: string;
        instapay_instructions_ar?: string;
      };
      messages: Array<Record<string, any>>;
    }>(`/api/mobile/captain/${encodeURIComponent(captainId)}/wallet/chat`, { cache: 'no-store' }),
  sendCaptainWalletChat: (
    captainId: string,
    body: {
      message_text?: string;
      claimed_amount?: number;
      payment_method?: 'vodafone_cash' | 'instapay' | '';
      receipt_image_url?: string;
    }
  ) =>
    request<{ ok: boolean; message: Record<string, any> }>(
      `/api/mobile/captain/${encodeURIComponent(captainId)}/wallet/chat`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  getRapidPricingProducts: (params?: {
    merchant_id?: string;
    category_id?: string;
    q?: string;
    filter?: 'all' | 'on_sale' | 'zero_price' | 'unavailable';
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.merchant_id && params.merchant_id !== 'all') qs.set('merchant_id', params.merchant_id);
    if (params?.category_id && params.category_id !== 'all') qs.set('category_id', params.category_id);
    if (params?.q) qs.set('q', params.q);
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      items: Array<{
        id: string;
        merchant_id: string;
        merchant_name: string;
        category_id: string;
        category_name: string;
        product_code: string;
        barcode: string;
        merchant_sku: string;
        name_ar: string;
        name_en: string;
        base_price: number;
        sale_price: number | null;
        discount_pct: number;
        is_offer: boolean;
        is_available: boolean;
        stock_quantity: number;
        updated_at: string;
      }>;
      total: number;
      page: number;
      limit: number;
      total_pages: number;
      summary: {
        total_products: number;
        on_sale_count: number;
        zero_price_count: number;
        unavailable_count: number;
      };
    }>(`/api/admin/rapid-pricing/products${suffix}`, { cache: 'no-store' });
  },
  rapidUpdateProductPrice: (
    productId: string,
    body: { base_price?: number; sale_price?: number | null; is_available?: boolean; reason?: string }
  ) =>
    request<{
      ok: boolean;
      product: any;
      undo_item: {
        product_id: string;
        name_ar: string;
        prev_base_price: number;
        prev_sale_price: number | null;
        prev_is_available: boolean;
        next_base_price: number;
        next_sale_price: number | null;
        next_is_available: boolean;
      };
    }>(`/api/admin/rapid-pricing/${encodeURIComponent(productId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  previewRapidBulkPricing: (body: {
    scope: {
      merchant_id?: string;
      category_id?: string;
      q?: string;
      filter?: string;
      product_ids?: string[];
    };
    mode:
      | 'percent_increase'
      | 'percent_decrease'
      | 'fixed_increase'
      | 'fixed_decrease'
      | 'set_sale_percent'
      | 'clear_sale';
    value: number;
    rounding: 'none' | '0.5' | '1' | '5';
  }) =>
    request<{
      total_matched: number;
      changed_count: number;
      avg_diff_pct: number;
      sample: Array<{
        id: string;
        name_ar: string;
        merchant_name: string;
        prev_base_price: number;
        next_base_price: number;
        prev_sale_price: number | null;
        next_sale_price: number | null;
        diff_amount: number;
        diff_pct: number;
      }>;
    }>('/api/admin/rapid-pricing/bulk-preview', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  applyRapidBulkPricing: (body: {
    scope: {
      merchant_id?: string;
      category_id?: string;
      q?: string;
      filter?: string;
      product_ids?: string[];
    };
    mode:
      | 'percent_increase'
      | 'percent_decrease'
      | 'fixed_increase'
      | 'fixed_decrease'
      | 'set_sale_percent'
      | 'clear_sale';
    value: number;
    rounding: 'none' | '0.5' | '1' | '5';
    reason?: string;
  }) =>
    request<{
      ok: boolean;
      batch_id: string;
      updated_count: number;
      undo_items: Array<{
        product_id: string;
        name_ar: string;
        prev_base_price: number;
        prev_sale_price: number | null;
        prev_is_available: boolean;
        next_base_price: number;
        next_sale_price: number | null;
        next_is_available: boolean;
      }>;
    }>('/api/admin/rapid-pricing/bulk-apply', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getRapidPricingExportUrl: (params?: {
    merchant_id?: string;
    category_id?: string;
    q?: string;
    filter?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.merchant_id && params.merchant_id !== 'all') qs.set('merchant_id', params.merchant_id);
    if (params?.category_id && params.category_id !== 'all') qs.set('category_id', params.category_id);
    if (params?.q) qs.set('q', params.q);
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiUrl(`/api/admin/rapid-pricing/export.xlsx${suffix}`);
  },
  previewRapidExcelPricing: (body: {
    rows?: Array<Record<string, unknown>>;
    raw_text?: string;
    merchant_id?: string;
  }) =>
    request<{
      total_rows: number;
      changed_count: number;
      unchanged_count: number;
      not_found_count: number;
      invalid_count: number;
      changes: Array<{
        product_id: string;
        name_ar: string;
        merchant_name: string;
        product_code: string;
        prev_base_price: number;
        next_base_price: number;
        prev_sale_price: number | null;
        next_sale_price: number | null;
        prev_is_available: boolean;
        next_is_available: boolean;
        diff_amount: number;
        diff_pct: number;
      }>;
      not_found_rows: Array<{ row_index: number; identifier: string }>;
      invalid_rows: Array<{ row_index: number; identifier: string; reason: string }>;
    }>('/api/admin/rapid-pricing/excel-preview', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  applyRapidExcelPricing: (body: {
    changes: Array<{
      product_id: string;
      next_base_price: number;
      next_sale_price: number | null;
      next_is_available?: boolean;
    }>;
    file_name?: string;
  }) =>
    request<{
      ok: boolean;
      batch_id: string;
      updated_count: number;
      undo_items: Array<{
        product_id: string;
        name_ar: string;
        prev_base_price: number;
        prev_sale_price: number | null;
        prev_is_available: boolean;
        next_base_price: number;
        next_sale_price: number | null;
        next_is_available: boolean;
      }>;
    }>('/api/admin/rapid-pricing/excel-apply', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  undoRapidPricing: (body: {
    items: Array<{
      product_id: string;
      prev_base_price: number;
      prev_sale_price: number | null;
      prev_is_available?: boolean;
    }>;
    label?: string;
  }) =>
    request<{ ok: boolean; restored_count: number }>('/api/admin/rapid-pricing/undo', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  resetCaptainCashDue: (captainId: string, note?: string) =>
    request<{
      ok: boolean;
      captain_id: string;
      captain_name: string;
      previous_amount: number;
      cash_on_hand: number;
      cash_due_to_platform: number;
    }>(`/api/admin/captains/${encodeURIComponent(captainId)}/reset-cash-due`, {
      method: 'POST',
      body: JSON.stringify({ note: note || '' }),
    }),

  // =========================================================================
  // Otlobha Rewards («افتحها من اطلبها») — Customer & Admin APIs
  // =========================================================================
  getRewardsPublicConfig: () =>
    request<{
      ok: boolean;
      enabled: boolean;
      show_on_home?: boolean;
      system_name_ar?: string;
      system_name_en?: string;
      description_ar?: string;
      hero_image_url?: string;
      chest_default_image_url?: string;
      primary_color?: string;
      accent_color?: string;
      sound_effects_enabled?: boolean;
      animations_enabled?: boolean;
      customer?: {
        available_keys: number;
        total_keys_earned: number;
        next_box_required_keys: number;
        ready_boxes_count: number;
        available_rewards_count: number;
        has_pending_reveal: boolean;
      } | null;
    }>('/api/rewards/public-config', { cache: 'no-store' }),

  getMyRewards: () =>
    request<{
      ok: boolean;
      authenticated: boolean;
      settings: any;
      account: {
        customer_id: string;
        available_keys: number;
        total_keys_earned: number;
        keys_spent: number;
        current_streak_orders: number;
      } | null;
      boxes: any[];
      campaigns: any[];
      my_rewards: any[];
      pending_reveal: any | null;
      key_history: any[];
    }>('/api/rewards/me', { cache: 'no-store' }),

  openRewardBox: (boxId: string, idempotencyKey?: string) => {
    const key = resolveIdempotencyKey({ boxId }, idempotencyKey, 'rwbox');
    return request<{
      ok: boolean;
      replayed?: boolean;
      opening_id: string;
      box_name_ar?: string;
      reward: any;
      available_keys: number;
    }>(`/api/rewards/boxes/${encodeURIComponent(boxId)}/open`, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ idempotency_key: key }),
    });
  },

  acknowledgeRewardOpening: (openingId: string) =>
    request<{ ok: boolean }>(`/api/rewards/openings/${encodeURIComponent(openingId)}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  evaluateCartRewards: (body: {
    subtotal: number;
    delivery_fee: number;
    merchant_ids: string[];
    category_ids?: string[];
    product_ids?: string[];
    coupon_code?: string;
    service_key?: string;
  }) =>
    request<{
      ok: boolean;
      enabled: boolean;
      authenticated?: boolean;
      rewards: Array<{
        id: string;
        reward_name_ar: string;
        reward_description_ar: string;
        reward_image_url: string;
        reward_type: string;
        reward_type_label_ar: string;
        value_type: string;
        discount_value: number;
        max_discount_cap: number;
        min_order_amount: number;
        merchant_id: string | null;
        merchant_name_ar: string | null;
        product_id: string | null;
        linked_product_name_ar: string | null;
        gift_item_name_ar: string;
        upgrade_label_ar: string;
        allow_stacking_with_coupons: boolean;
        auto_apply: boolean;
        terms_ar: string;
        expires_at: string | null;
        eligible: boolean;
        ineligible_reason: string | null;
        preview_discount: number;
        preview_free_delivery: boolean;
        preview_gift_item: { product_id: string | null; name_ar: string; merchant_id: string | null } | null;
        preview_upgrade_note: string | null;
      }>;
    }>('/api/rewards/cart/evaluate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // «رادار اطلبها – تحدي المفتاح» APIs
  getMyRadarChallenge: () =>
    request<{
      ok: boolean;
      enabled: boolean;
      challenge: {
        id: string;
        question_ar: string;
        options: Array<{ value: boolean; label_ar: string }>;
        expires_at: string;
      } | null;
      cycle: { sent: number; monthly_limit: number; correct: number; keys_won: number };
    }>('/api/radar/me', { cache: 'no-store' }),

  answerRadarChallenge: (challengeId: string, hasOrder: boolean) =>
    request<{ ok: boolean; correct?: boolean; key_granted?: boolean; message_ar?: string; available_keys?: number; error?: string }>(
      `/api/radar/challenges/${encodeURIComponent(challengeId)}/answer`,
      { method: 'POST', body: JSON.stringify({ has_order: hasOrder }) }
    ),

  getAdminRadar: (customerId?: string) =>
    request<{ ok: boolean; settings: any; stats: any; log: any[] }>(
      `/api/admin/radar${customerId ? `?customer_id=${encodeURIComponent(customerId)}` : ''}`,
      { cache: 'no-store' }
    ),

  updateAdminRadarSettings: (body: Record<string, unknown>) =>
    request<{ ok: boolean; settings: any }>('/api/admin/radar/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  getAdminAbandonedCart: () =>
    request<{ ok: boolean; settings: any; stats: any; log: any[] }>('/api/admin/abandoned-cart', {
      cache: 'no-store',
    }),

  updateAdminAbandonedCartSettings: (body: Record<string, unknown>) =>
    request<{ ok: boolean; settings: any }>('/api/admin/abandoned-cart/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  getMyScratchCoupons: () =>
    request<{ ok: boolean; enabled: boolean; keys_per_card: number; available_keys: number; cards_today: number; max_cards_per_customer_per_day: number; validity_days: number; possible_prizes: any[]; cards: any[] }>(
      '/api/rewards/scratch/me',
      { cache: 'no-store' }
    ),

  issueScratchCoupon: () =>
    request<{ ok: boolean; card: any; available_keys: number }>('/api/rewards/scratch/issue', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  revealScratchCoupon: (cardId: string) =>
    request<{ ok: boolean; card: any; available_keys: number }>(
      `/api/rewards/scratch/${encodeURIComponent(cardId)}/reveal`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  getAdminScratchCoupons: () =>
    request<{ ok: boolean; settings: any; stats: any; log: any[] }>('/api/admin/scratch-coupons', {
      cache: 'no-store',
    }),

  updateAdminScratchCouponSettings: (body: Record<string, unknown>) =>
    request<{ ok: boolean; settings: any }>('/api/admin/scratch-coupons/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // Admin Rewards Management APIs
  getAdminRewardsOverview: () =>
    request<{
      ok: boolean;
      reward_types: Array<{ key: string; label_ar: string; effect_mode: string }>;
      settings: any;
      campaigns: any[];
      boxes: any[];
      prizes: any[];
      analytics: {
        total_keys_awarded: number;
        available_keys_outstanding: number;
        participating_customers: number;
        boxes_opened: number;
        active_boxes_count: number;
        rewards_issued: number;
        rewards_used: number;
        rewards_available: number;
        rewards_expired: number;
        actual_rewards_cost: number;
        conversion_rate_pct: number;
        top_prizes: any[];
        unused_holders: any[];
      };
      pending_approvals: any[];
      audit_logs: any[];
    }>('/api/admin/rewards/overview', { cache: 'no-store' }),

  updateAdminRewardsSettings: (body: Record<string, unknown>) =>
    request<{ ok: boolean; settings: any }>('/api/admin/rewards/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  createAdminRewardCampaign: (body: Record<string, unknown>) =>
    request<{ ok: boolean; id: string }>('/api/admin/rewards/campaigns', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateAdminRewardCampaign: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/admin/rewards/campaigns/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteAdminRewardCampaign: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/rewards/campaigns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  searchAdminRewardProducts: (params?: { q?: string; merchant_id?: string; category_id?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.merchant_id?.trim()) qs.set('merchant_id', params.merchant_id.trim());
    if (params?.category_id?.trim()) qs.set('category_id', params.category_id.trim());
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      products: Array<{
        id: string;
        name_ar: string;
        name_en: string;
        merchant_id: string;
        merchant_name_ar: string;
        category_id: string;
        category_name_ar: string;
        base_price: number;
        sale_price: number | null;
        effective_price: number;
        image_url: string;
        stock_quantity: number;
        is_available: boolean;
      }>;
    }>(`/api/admin/rewards/products-search${suffix}`, { cache: 'no-store' });
  },

  createAdminRewardBox: (body: Record<string, unknown>) =>
    request<{ ok: boolean; id: string }>('/api/admin/rewards/boxes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateAdminRewardBox: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/admin/rewards/boxes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteAdminRewardBox: (id: string, force = false) =>
    request<{ ok: boolean }>(`/api/admin/rewards/boxes/${encodeURIComponent(id)}${force ? '?force=1' : ''}`, {
      method: 'DELETE',
    }),

  attachPrizeToRewardBox: (boxId: string, prizeId: string, dropWeight?: number) =>
    request<{ ok: boolean }>(`/api/admin/rewards/boxes/${encodeURIComponent(boxId)}/prizes`, {
      method: 'POST',
      body: JSON.stringify({ prize_id: prizeId, ...(dropWeight !== undefined ? { drop_weight: dropWeight } : {}) }),
    }),

  detachPrizeFromRewardBox: (boxId: string, prizeId: string) =>
    request<{ ok: boolean }>(
      `/api/admin/rewards/boxes/${encodeURIComponent(boxId)}/prizes/${encodeURIComponent(prizeId)}`,
      { method: 'DELETE' }
    ),

  createAdminRewardPrize: (body: Record<string, unknown>) =>
    request<{ ok: boolean; id: string }>('/api/admin/rewards/prizes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateAdminRewardPrize: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/admin/rewards/prizes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteAdminRewardPrize: (id: string, force = false) =>
    request<{ ok: boolean }>(`/api/admin/rewards/prizes/${encodeURIComponent(id)}${force ? '?force=1' : ''}`, {
      method: 'DELETE',
    }),

  searchAdminRewardCustomers: (q = '') =>
    request<{ ok: boolean; customers: any[] }>(
      `/api/admin/rewards/customers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`,
      { cache: 'no-store' }
    ),

  getAdminRewardCustomerDetail: (customerId: string) =>
    request<{
      ok: boolean;
      customer: any;
      account: any;
      rewards: any[];
      key_ledger: any[];
      openings: any[];
    }>(`/api/admin/rewards/customers/${encodeURIComponent(customerId)}`, { cache: 'no-store' }),

  grantAdminReward: (body: {
    customer_id: string;
    keys?: number;
    mode?: 'add' | 'set';
    prize_id?: string;
    note_ar?: string;
  }) =>
    request<{ ok: boolean }>('/api/admin/rewards/grant', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteAdminCustomerReward: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/rewards/customer-rewards/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  resetAdminCustomerBoxOpens: (customerId: string, body?: { box_id?: string; clear_pending_only?: boolean }) =>
    request<{ ok: boolean }>(`/api/admin/rewards/customers/${encodeURIComponent(customerId)}/reset-opens`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  updateCustomerRewardApproval: (id: string, decision: 'approved' | 'rejected') =>
    request<{ ok: boolean }>(`/api/admin/rewards/customer-rewards/${encodeURIComponent(id)}/approval`, {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    }),

  // =========================================================================
  // Automatic WhatsApp Provider Alerts Control Panel APIs
  // =========================================================================
  getAdminWhatsappStatus: (limit = 60) =>
    request<{
      ok: boolean;
      settings: {
        id: string;
        is_enabled: boolean;
        transport_mode: 'baileys_qr' | 'meta_cloud_api' | 'webhook_gateway';
        sender_phone: string;
        default_country_code: string;
        respect_provider_availability: boolean;
        notify_merchants: boolean;
        notify_captains: boolean;
        notify_service_providers: boolean;
        broadcast_unassigned_captains: boolean;
        max_broadcast_recipients: number;
        meta_phone_number_id: string;
        meta_access_token: string;
        meta_access_token_masked?: string;
        meta_template_name: string;
        meta_language: string;
        gateway_url: string;
        gateway_token: string;
        gateway_token_masked?: string;
        merchant_template_ar: string;
        captain_template_ar: string;
        service_provider_template_ar: string;
        updated_by: string;
        updated_at: string;
      };
      connection: {
        status: 'disconnected' | 'connecting' | 'qr_ready' | 'pairing_code_ready' | 'connected' | 'logged_out' | 'error';
        has_saved_session: boolean;
        connected_phone: string | null;
        connected_jid: string | null;
        qr_data_url: string | null;
        qr_raw_present: boolean;
        pairing_code: string | null;
        error: string | null;
      };
      stats: {
        total: number;
        sent_count: number;
        failed_count: number;
        skipped_count: number;
      };
      logs: Array<{
        id: string;
        event_type: string;
        recipient_role: string;
        recipient_id: string;
        recipient_name: string;
        recipient_phone: string;
        sender_phone: string;
        reference_type: string;
        reference_id: string;
        reference_number: string;
        message_text: string;
        status: 'sent' | 'failed' | 'skipped_unavailable' | 'skipped_disabled';
        error_message: string;
        transport_mode: string;
        created_at: string;
      }>;
    }>(`/api/admin/whatsapp/status?limit=${encodeURIComponent(String(limit))}`, { cache: 'no-store' }),

  updateAdminWhatsappSettings: (body: Record<string, unknown>) =>
    request<{ ok: boolean; settings: any }>('/api/admin/whatsapp/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  connectAdminWhatsapp: (body: { mode: 'qr' | 'pairing_code'; phone?: string; force_fresh?: boolean }) =>
    request<{
      ok: boolean;
      connection: {
        status: string;
        qr_data_url: string | null;
        pairing_code: string | null;
        connected_phone: string | null;
        error: string | null;
      };
    }>('/api/admin/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  disconnectAdminWhatsapp: (clear_auth = false) =>
    request<{ ok: boolean }>('/api/admin/whatsapp/disconnect', {
      method: 'POST',
      body: JSON.stringify({ clear_auth }),
    }),

  sendAdminWhatsappTest: (body: { phone: string; message?: string }) =>
    request<{ ok: boolean; sent_to: string }>('/api/admin/whatsapp/test', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  retryAdminWhatsappLog: (id: string) =>
    request<{ ok: boolean; sent_to: string }>(`/api/admin/whatsapp/retry/${encodeURIComponent(id)}`, {
      method: 'POST',
    }),

  clearAdminWhatsappLogs: () =>
    request<{ ok: boolean }>('/api/admin/whatsapp/logs', {
      method: 'DELETE',
    }),
};







