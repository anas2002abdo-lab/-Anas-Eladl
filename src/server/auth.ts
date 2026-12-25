import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { NextFunction, Request, Response } from 'express';
import type { WebSocket } from 'ws';
import { db, isPhoneBanned, uid } from './db.ts';

export const ACCESS_TOKEN_TTL_SEC = 24 * 60 * 60; // 24 hours (live session & token_version checked on every request)
export const REFRESH_TOKEN_TTL_SEC = 90 * 24 * 60 * 60; // 90 days sliding window

export const ACCESS_COOKIE_NAME = 'otlobha_access_token';
export const REFRESH_COOKIE_NAME = 'otlobha_refresh_token';

export const ALL_ADMIN_ROLES = [
  'super_admin',
  'general_manager',
  'operations_manager',
  'finance_manager',
  'captain_manager',
  'merchant_manager',
  'market_moderator',
  'customer_support',
  'pharmacy_supervisor',
  'ai_office_manager',
  'ai_orders_captains',
  'ai_customer_support',
  'ai_marketing',
  'ai_finance',
  'ai_partnerships',
] as const;

export const CANONICAL_ADMIN_ROLES = [
  'operations_manager',
  'customer_support',
  'finance_manager',
  'super_admin',
  'ai_office_manager',
  'ai_orders_captains',
  'ai_customer_support',
  'ai_marketing',
  'ai_finance',
  'ai_partnerships',
] as const;

// AI office daily-operations roles: one platform account per AI employee so
// audit_logs show who did what. Full operational visibility for the manager,
// scoped reads for the rest, and direct execution of an explicit allowlist
// of daily-ops writes per role (see AI_OFFICE_OPERATOR_ALLOWED_WRITES).
// Enforcement lives in enforceAiOfficeOperatorGuard() (central,
// method+path+body based), not only in these permission lists, because
// several write endpoints are gated by role membership alone
// (requireRole(...ALL_ADMIN_ROLES)) and some permissions below (e.g.
// captains.review, merchants.verify) also unlock sensitive endpoints that
// must stay blocked for these roles. Offers/coupons/deals, price/discount
// changes and promotional broadcasts are owner-order-only and are NOT
// allowlisted for any AI role, including marketing.
export const AI_OFFICE_ROLES = [
  'ai_office_manager',
  'ai_orders_captains',
  'ai_customer_support',
  'ai_marketing',
  'ai_finance',
  'ai_partnerships',
] as const;

export type AiOfficeRole = (typeof AI_OFFICE_ROLES)[number];

export function isAiOfficeRole(role?: string | null): role is AiOfficeRole {
  return Boolean(role) && (AI_OFFICE_ROLES as readonly string[]).includes(String(role));
}

export const AI_OFFICE_ROLE_PERMISSIONS: Record<AiOfficeRole, readonly string[]> = {
  ai_office_manager: [
    'orders.view',
    'customers.view',
    'captains.monitor',
    'reports.view',
    'ledger.view',
    'chat.view',
    'alerts.view',
    'audit.view',
    'orders.reassign',
    'complaints.resolve',
    'chat.intervene',
    'alerts.ack',
    'alerts.resolve',
    'alerts.escalate',
    'captains.review',
    'merchants.verify',
    'market.approve',
  ],
  ai_orders_captains: [
    'orders.view',
    'customers.view',
    'captains.monitor',
    'chat.view',
    'alerts.view',
    'orders.reassign',
    'captains.review',
    'alerts.ack',
    'alerts.resolve',
    'alerts.escalate',
  ],
  ai_customer_support: [
    'orders.view',
    'customers.view',
    'chat.view',
    'alerts.view',
    'complaints.resolve',
    'chat.intervene',
    'alerts.ack',
    'alerts.resolve',
    'alerts.escalate',
    'market.approve',
  ],
  ai_marketing: [
    'orders.view',
    'reports.view',
    'alerts.view',
  ],
  ai_finance: [
    'orders.view',
    'captains.monitor',
    'reports.view',
    'ledger.view',
    'alerts.view',
  ],
  ai_partnerships: [
    'orders.view',
    'reports.view',
    'alerts.view',
    'merchants.verify',
  ],
};

export function aiOfficeRolePermissions(role?: string | null): readonly string[] {
  return isAiOfficeRole(role) ? AI_OFFICE_ROLE_PERMISSIONS[role] : [];
}

// Manager permissions (full daily-ops set), kept as a named export.
export const AI_OFFICE_OPERATOR_PERMISSIONS: readonly string[] =
  AI_OFFICE_ROLE_PERMISSIONS.ai_office_manager;

export type CanonicalAdminRole = (typeof CANONICAL_ADMIN_ROLES)[number];

export const ADMIN_RBAC_ROLE_DEFINITIONS: Record<
  CanonicalAdminRole,
  {
    code: CanonicalAdminRole;
    name_ar: string;
    name_en: string;
    description_ar: string;
    permissions: string[];
  }
> = {
  operations_manager: {
    code: 'operations_manager',
    name_ar: 'المدير التشغيلي',
    name_en: 'Operations Manager',
    description_ar: 'يدمج صلاحيات مدير العمليات ومسؤول الكباتن والأسطول ومسؤول المتاجر',
    permissions: [
      'orders.view',
      'orders.reassign',
      'dispatch.manage',
      'zones.manage',
      'captains.monitor',
      'captains.review',
      'captains.suspend',
      'docs.verify',
      'merchants.verify',
      'merchants.commission',
      'pharmacy.verify_license',
      'reports.view',
      'alerts.view',
      'alerts.ack',
      'alerts.resolve',
      'alerts.escalate',
      'chat.view',
      'chat.intervene',
      // سوق اطلبها (2026-12-25): Ahmed moderates the market from Gomaa's
      // operations_manager account, so the role itself carries market.*.
      'market.approve',
      'market.delete',
      'market.disputes',
    ],
  },
  customer_support: {
    code: 'customer_support',
    name_ar: 'موظف الدعم الفني',
    name_en: 'Support Agent',
    description_ar: 'إدارة الشكاوى وتذاكر الدعم ومراقبة المحادثات والتصعيد دون صلاحيات مالية أو تشغيلية حساسة',
    permissions: [
      'orders.view',
      'complaints.resolve',
      'complaints.pharmacy',
      'support.manage',
      'chat.view',
      'chat.intervene',
      'alerts.view',
      'alerts.ack',
      'alerts.escalate',
      'customers.view',
      'refunds.request',
    ],
  },
  finance_manager: {
    code: 'finance_manager',
    name_ar: 'المحاسب',
    name_en: 'Accountant',
    description_ar: 'مراجعة الإيرادات والعمولات والدفتر المالي والتسويات والاستردادات وتصدير التقارير المالية فقط',
    permissions: [
      'ledger.view',
      'settlements.approve',
      'wallet.adjust_with_reason',
      'refunds.process',
      'coupons.manage',
      'pricing.manage',
      'reports.view',
      'reports.export',
      'alerts.view',
      'alerts.ack',
      'alerts.resolve',
    ],
  },
  super_admin: {
    code: 'super_admin',
    name_ar: 'السوبر أدمن (مالك المنظومة)',
    name_en: 'Super Admin (Owner)',
    description_ar: 'صلاحيات كاملة غير مقيدة لإدارة النظام والموظفين والتنبيهات والأمان',
    permissions: ['*'],
  },
  ai_office_manager: {
    code: 'ai_office_manager',
    name_ar: 'جمعة – مدير العمليات (AI)',
    name_en: 'AI Office Manager (Gomaa)',
    description_ar: 'يشرف على التشغيل اليومي كله: يرى كل البيانات والتقارير وسجل الأحداث وينفذ كل مهام التشغيل المسموحة للفريق',
    permissions: [...AI_OFFICE_ROLE_PERMISSIONS.ai_office_manager],
  },
  ai_orders_captains: {
    code: 'ai_orders_captains',
    name_ar: 'محمود – طلبات وكباتن (AI)',
    name_en: 'AI Orders & Captains (Mahmoud)',
    description_ar: 'يدير الطلبات والإسناد وحالة الكباتن والمشاوير؛ لا أسعار ولا عروض ولا فلوس ولا حذف',
    permissions: [...AI_OFFICE_ROLE_PERMISSIONS.ai_orders_captains],
  },
  ai_customer_support: {
    code: 'ai_customer_support',
    name_ar: 'سارة – خدمة العملاء (AI)',
    name_en: 'AI Customer Support (Sara)',
    description_ar: 'يرد على العملاء ويحل الشكاوى وتذاكر الدعم؛ لا أسعار ولا عروض ولا فلوس ولا حذف',
    permissions: [...AI_OFFICE_ROLE_PERMISSIONS.ai_customer_support],
  },
  ai_marketing: {
    code: 'ai_marketing',
    name_ar: 'كريم – تسويق (AI)',
    name_en: 'AI Marketing (Karim)',
    description_ar: 'يقرأ بيانات التسويق والتقارير ويقترح العروض والكوبونات؛ تنفيذ العروض والكوبونات والإشعارات الترويجية بأمر المالك فقط',
    permissions: [...AI_OFFICE_ROLE_PERMISSIONS.ai_marketing],
  },
  ai_finance: {
    code: 'ai_finance',
    name_ar: 'منى – حسابات (AI)',
    name_en: 'AI Finance (Mona)',
    description_ar: 'يرى الحسابات والدفتر والتسويات والتقارير ويرد في شات محفظة الكباتن؛ لا أي حركة فلوس',
    permissions: [...AI_OFFICE_ROLE_PERMISSIONS.ai_finance],
  },
  ai_partnerships: {
    code: 'ai_partnerships',
    name_ar: 'عمر – شراكات ومحلات (AI)',
    name_en: 'AI Partnerships (Omar)',
    description_ar: 'يتابع المحلات والمنتجات: فتح/قفل محل وتوفر ومخزون المنتجات؛ لا أسعار ولا عروض ولا عمولات ولا اعتماد محلات',
    permissions: [...AI_OFFICE_ROLE_PERMISSIONS.ai_partnerships],
  },
};

export interface AdminServiceGroupDef {
  id: 'core_stores' | 'ops_customers' | 'finance_system';
  label_ar: string;
  label_en: string;
}

export interface AdminDelegatableServiceDef {
  key: string;
  group: AdminServiceGroupDef['id'];
  label_ar: string;
  label_en: string;
  desc_ar: string;
  permissions: string[];
}

export const ADMIN_SERVICE_GROUPS: AdminServiceGroupDef[] = [
  { id: 'core_stores', label_ar: 'رئيسية وربط المتاجر', label_en: 'Core & Store Linking' },
  { id: 'ops_customers', label_ar: 'التشغيل والعملاء', label_en: 'Operations & Customers' },
  { id: 'finance_system', label_ar: 'المالية والنظام', label_en: 'Finance & System' },
];

export const ADMIN_DELEGATABLE_SERVICES: AdminDelegatableServiceDef[] = [
  // Group 1: رئيسية وربط المتاجر
  {
    key: 'central_catalog',
    group: 'core_stores',
    label_ar: 'الكتالوج المركزي والمقارنة',
    label_en: 'Central Catalog & Matching',
    desc_ar: 'إدارة المنتجات الموحدة ومقارنة ومراجعة طلبات المطابقة',
    permissions: ['merchants.verify', 'orders.view'],
  },
  {
    key: 'merchant_products',
    group: 'core_stores',
    label_ar: 'منتجات المتاجر والأقسام',
    label_en: 'Store Products & Categories',
    desc_ar: 'إدارة منتجات التجار والأقسام والتوفر والأسعار',
    permissions: ['merchants.verify', 'orders.view'],
  },
  {
    key: 'smart_recipes',
    group: 'core_stores',
    label_ar: 'الوصفات الذكية',
    label_en: 'Smart Recipes',
    desc_ar: 'إدارة الوصفات الذكية وربط مكوناتها بالمنتجات',
    permissions: ['merchants.verify', 'orders.view'],
  },
  {
    key: 'invoice_design',
    group: 'core_stores',
    label_ar: 'تصميم فاتورة العميل',
    label_en: 'Customer Invoice Design',
    desc_ar: 'تخصيص قالب وشعار وبيانات فاتورة العميل',
    permissions: ['orders.view', 'merchants.verify'],
  },
  // Group 2: التشغيل والعملاء
  {
    key: 'merchant_requests',
    group: 'ops_customers',
    label_ar: 'طلبات انضمام التجار',
    label_en: 'Merchant Join Requests',
    desc_ar: 'فحص وقبول أو رفض طلبات انضمام التجار الجدد',
    permissions: ['merchants.verify', 'pharmacy.verify_license'],
  },
  {
    key: 'merchants_orders',
    group: 'ops_customers',
    label_ar: 'التجار والصيدليات والطلبات',
    label_en: 'Merchants, Pharmacies & Orders',
    desc_ar: 'مراقبة الطلبات والمتاجر والتجهيز وإسناد الكباتن',
    permissions: ['orders.view', 'orders.reassign', 'dispatch.manage', 'merchants.verify', 'alerts.view', 'alerts.ack', 'alerts.resolve', 'chat.view', 'chat.intervene'],
  },
  {
    key: 'store_reviews',
    group: 'ops_customers',
    label_ar: 'تقييمات المتاجر والرقابة',
    label_en: 'Store Reviews & Moderation',
    desc_ar: 'مراجعة تقييمات المتاجر والمنتجات وبلاغات الإساءة',
    permissions: ['merchants.verify', 'complaints.resolve'],
  },
  {
    key: 'rides',
    group: 'ops_customers',
    label_ar: 'إدارة المشاوير',
    label_en: 'Rides Management',
    desc_ar: 'متابعة رحلات المشاوير وإسناد الكباتن وحل نزاعات الرحلات',
    permissions: ['orders.view', 'orders.reassign', 'dispatch.manage', 'captains.monitor'],
  },
  {
    key: 'parcels',
    group: 'ops_customers',
    label_ar: 'اطلبها طرود وانقل أشيائك',
    label_en: 'Parcels & Moving',
    desc_ar: 'متابعة طلبات شحن الطرود والنقل وتوزيعها',
    permissions: ['orders.view', 'orders.reassign', 'dispatch.manage'],
  },
  {
    key: 'services_craftsmen',
    group: 'ops_customers',
    label_ar: 'اطلبها خدمات والصنايعية',
    label_en: 'Home Services & Craftsmen',
    desc_ar: 'إدارة أقسام الخدمات واعتماد الصنايعية وإسناد الطلبات',
    permissions: ['services.manage', 'orders.view', 'orders.reassign'],
  },
  {
    key: 'customers',
    group: 'ops_customers',
    label_ar: 'العملاء والمستخدمون',
    label_en: 'Customers & Users',
    desc_ar: 'استعراض حسابات العملاء وسجل طلباتهم وحالات التفعيل',
    permissions: ['customers.view', 'orders.view'],
  },
  {
    key: 'captains',
    group: 'ops_customers',
    label_ar: 'الكباتن وتوثيق المركبات',
    label_en: 'Captains & Vehicle KYC',
    desc_ar: 'مراقبة الأسطول الحي واعتماد الكباتن وتوثيق المركبات',
    permissions: ['captains.monitor', 'captains.review', 'captains.suspend', 'docs.verify'],
  },
  {
    key: 'market_management',
    group: 'ops_customers',
    label_ar: 'إدارة السوق',
    label_en: 'Open Market Moderation',
    desc_ar: 'مراجعة واعتماد أو حذف إعلانات السوق المفتوح',
    permissions: ['market.approve', 'market.delete', 'market.disputes'],
  },
  {
    key: 'support_center',
    group: 'ops_customers',
    label_ar: 'التواصل مع العملاء والدعم',
    label_en: 'Customer Support & Chat',
    desc_ar: 'تذاكر الدعم والشكاوى ومراقبة والتدخل في محادثات الطلبات',
    permissions: ['support.manage', 'complaints.resolve', 'complaints.pharmacy', 'chat.view', 'chat.intervene', 'customers.view', 'orders.view', 'alerts.view', 'alerts.ack', 'alerts.escalate'],
  },
  {
    key: 'auto_chat_messages',
    group: 'ops_customers',
    label_ar: 'رسائل الشات التلقائية',
    label_en: 'Automated Chat Messages',
    desc_ar: 'ضبط رسائل الترحيب والردود التلقائية داخل محادثات الطلبات',
    permissions: ['support.manage', 'chat.intervene'],
  },
  {
    key: 'notifications_campaigns',
    group: 'ops_customers',
    label_ar: 'الإشعارات والحملات',
    label_en: 'Notifications & Campaigns',
    desc_ar: 'إرسال الإشعارات الفورية للعملاء والكباتن والتجار وفريق الإدارة',
    permissions: ['alerts.view', 'alerts.ack', 'alerts.resolve', 'alerts.escalate', 'notifications.send'],
  },
  // Group 3: المالية والنظام
  {
    key: 'pricing_finance',
    group: 'finance_system',
    label_ar: 'التسعير والتوزيع والمالية',
    label_en: 'Pricing, Dispatch & Model',
    desc_ar: 'إدارة قواعد التسعير وخوارزمية التوزيع والنموذج المالي',
    permissions: ['pricing.manage', 'dispatch.manage', 'reports.view'],
  },
  {
    key: 'services_zones',
    group: 'finance_system',
    label_ar: 'الخدمات ومناطق المنزلة',
    label_en: 'Services & Manzala Zones',
    desc_ar: 'تشغيل/إيقاف الخدمات وإدارة مناطق وقرى المنزلة ورسوم التوصيل',
    permissions: ['services.manage', 'zones.manage'],
  },
  {
    key: 'finance_ledger',
    group: 'finance_system',
    label_ar: 'الدفتر المالي والمحافظ',
    label_en: 'Finance Ledger & Wallets',
    desc_ar: 'الدفتر المالي والتسويات وتعديل المحافظ والكوبونات والتقارير',
    permissions: ['ledger.view', 'settlements.approve', 'wallet.adjust_with_reason', 'refunds.process', 'coupons.manage', 'reports.view', 'reports.export'],
  },
  {
    key: 'cloud_database',
    group: 'finance_system',
    label_ar: 'قاعدة البيانات السحابية',
    label_en: 'Cloud Database Sync',
    desc_ar: 'متابعة حالة المزامنة والنسخ الاحتياطي السحابي لقاعدة البيانات',
    permissions: ['reports.view', 'audit.view'],
  },
  {
    key: 'roles_complaints',
    group: 'finance_system',
    label_ar: 'الصلاحيات والشكاوى',
    label_en: 'Roles, Staff & Complaints',
    desc_ar: 'متابعة الشكاوى وسجل التدقيق وإدارة صلاحيات الفريق',
    permissions: ['complaints.resolve', 'audit.view', 'reports.view'],
  },
];

export const ALL_ADMIN_SERVICE_KEYS = ADMIN_DELEGATABLE_SERVICES.map((s) => s.key);
const ADMIN_SERVICE_MAP = new Map(ADMIN_DELEGATABLE_SERVICES.map((s) => [s.key, s]));

export const DEFAULT_SERVICES_BY_ROLE: Record<CanonicalAdminRole, string[]> = {
  super_admin: [...ALL_ADMIN_SERVICE_KEYS],
  operations_manager: [
    'central_catalog',
    'merchant_products',
    'smart_recipes',
    'invoice_design',
    'merchant_requests',
    'merchants_orders',
    'store_reviews',
    'rides',
    'parcels',
    'services_craftsmen',
    'customers',
    'captains',
    'market_management',
    'notifications_campaigns',
    'services_zones',
  ],
  customer_support: [
    'merchants_orders',
    'store_reviews',
    'customers',
    'support_center',
    'auto_chat_messages',
    'notifications_campaigns',
    'roles_complaints',
  ],
  finance_manager: [
    'pricing_finance',
    'finance_ledger',
    'notifications_campaigns',
  ],
  // Visibility only: every section is shown, but the method guard blocks writes.
  ai_office_manager: [...ALL_ADMIN_SERVICE_KEYS],
  ai_orders_captains: [...ALL_ADMIN_SERVICE_KEYS],
  ai_customer_support: [...ALL_ADMIN_SERVICE_KEYS],
  ai_marketing: [...ALL_ADMIN_SERVICE_KEYS],
  ai_finance: [...ALL_ADMIN_SERVICE_KEYS],
  ai_partnerships: [...ALL_ADMIN_SERVICE_KEYS],
};

export function getDefaultServicesForRole(roleCode: string): string[] {
  const canonical = roleCode as CanonicalAdminRole;
  return [...(DEFAULT_SERVICES_BY_ROLE[canonical] || DEFAULT_SERVICES_BY_ROLE.operations_manager)];
}

export function extractDelegatedServices(roleCode: string, permissions: string[]): string[] {
  if (isAiOfficeRole(roleCode)) {
    return [...ALL_ADMIN_SERVICE_KEYS];
  }
  if (roleCode === 'super_admin' || permissions.includes('*')) {
    return [...ALL_ADMIN_SERVICE_KEYS];
  }
  const explicit = permissions
    .filter((p) => p.startsWith('svc:'))
    .map((p) => p.slice(4))
    .filter((k) => ADMIN_SERVICE_MAP.has(k));
  if (explicit.length > 0) {
    return Array.from(new Set(explicit));
  }
  return getDefaultServicesForRole(roleCode);
}

export function compileDelegatedServicesToPermissions(
  serviceKeys: string[],
  baseRoleCode?: string
): { validServices: string[]; compiledPermissions: string[] } {
  const validServices = Array.from(
    new Set(
      serviceKeys
        .map((k) => String(k || '').trim())
        .filter((k) => ADMIN_SERVICE_MAP.has(k))
    )
  );
  const permSet = new Set<string>(['alerts.view']);
  for (const key of validServices) {
    permSet.add(`svc:${key}`);
    const def = ADMIN_SERVICE_MAP.get(key);
    if (def) {
      for (const perm of def.permissions) {
        if (perm !== '*' && perm !== 'staff.manage') {
          permSet.add(perm);
        }
      }
    }
  }
  // Never strip core read-only reports/alerts when empty
  if (baseRoleCode === 'super_admin') {
    permSet.add('*');
  }
  if (isAiOfficeRole(baseRoleCode)) {
    // Delegated-service selection must never widen this role beyond its fixed
    // permission set; keep only the svc: markers plus the operator perms.
    const svcMarkers = Array.from(permSet).filter((perm) => perm.startsWith('svc:'));
    return {
      validServices,
      compiledPermissions: Array.from(new Set([...svcMarkers, ...aiOfficeRolePermissions(baseRoleCode)])),
    };
  }
  return {
    validServices,
    compiledPermissions: Array.from(permSet),
  };
}

export const CUSTOMER_APP_PRODUCT_ADMIN_EMAIL = 'anas2002abdo@gmail.com';
export const ORDER_DISPATCH_ADMIN_EMAIL = 'anas2002abdo@gmail.com';
export const DEDICATED_CAPTAINS_MERCHANT_EMAIL = 'anas2002abdo@gmail.com';
export const PROTECTED_OWNER_EMAIL = 'anas2002abdo@gmail.com';

export function isDedicatedCaptainsMerchantEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === DEDICATED_CAPTAINS_MERCHANT_EMAIL;
}

export function isProtectedOwnerEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === PROTECTED_OWNER_EMAIL;
}

export function isOrderDispatchAdmin(auth?: AuthContext | null): boolean {
  if (!auth) return false;
  if (auth.actorType !== 'admin') return false;
  const normalizedEmail = String(auth.email || '').trim().toLowerCase();
  if (normalizedEmail !== ORDER_DISPATCH_ADMIN_EMAIL) return false;
  if (auth.profile?.is_active === false) return false;
  const activeAdmin = db
    .prepare('SELECT id FROM admin_users WHERE id = ? AND LOWER(email) = ? AND is_active = 1 LIMIT 1')
    .get(auth.id, ORDER_DISPATCH_ADMIN_EMAIL) as { id?: string } | undefined;
  return Boolean(activeAdmin?.id);
}

export function canAssignOrReassignOrders(auth?: AuthContext | null): boolean {
  if (!auth) return false;
  if (auth.actorType !== 'admin' && !(ALL_ADMIN_ROLES as readonly string[]).includes(auth.role)) {
    return false;
  }
  if (auth.profile?.is_active === false) return false;
  if (auth.role === 'super_admin') return true;
  if (isOrderDispatchAdmin(auth)) return true;
  return hasAuthPermission(auth, 'orders.reassign', 'dispatch.manage');
}

export function isCustomerAppProductAdmin(auth?: AuthContext | null): boolean {
  if (!auth) return false;
  // Strictly require a real authenticated customer session in the Customer App.
  // Never grant Customer App storefront edit mode from an Admin Dashboard cookie
  // (which could bleed into Guest Visitor mode in the same browser).
  if (auth.actorType !== 'customer') return false;
  const normalizedEmail = String(auth.email || '').trim().toLowerCase();
  if (normalizedEmail !== CUSTOMER_APP_PRODUCT_ADMIN_EMAIL) return false;
  if (!Boolean(auth.profile?.is_email_verified)) return false;

  const customerRow = db
    .prepare('SELECT email, is_email_verified, status FROM customers WHERE id = ? LIMIT 1')
    .get(auth.id) as { email?: string | null; is_email_verified?: number; status?: string | null } | undefined;
  if (!customerRow) return false;
  if (String(customerRow.email || '').trim().toLowerCase() !== CUSTOMER_APP_PRODUCT_ADMIN_EMAIL) return false;
  if (!Boolean(customerRow.is_email_verified)) return false;
  if (String(customerRow.status || 'active').toLowerCase() !== 'active') return false;

  const activeAdmin = db
    .prepare('SELECT id FROM admin_users WHERE LOWER(email) = ? AND is_active = 1 LIMIT 1')
    .get(CUSTOMER_APP_PRODUCT_ADMIN_EMAIL) as { id?: string } | undefined;
  return Boolean(activeAdmin?.id);
}

export type ActorType = 'admin' | 'merchant' | 'service_provider' | 'captain' | 'customer';

export interface AuthContext {
  id: string;
  role: string;
  actorType: ActorType;
  sessionId: string;
  fullName: string;
  email: string | null;
  roleNameAr?: string;
  roleNameEn?: string;
  permissions: string[];
  profile: Record<string, unknown>;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

let persistedAccessSecret: string | null = null;
let persistedRefreshSecret: string | null = null;
let ephemeralAccessSecret: string | null = null;
let ephemeralRefreshSecret: string | null = null;
let devNoticeLogged = false;

export function hydratePersistedAuthSecrets(secrets: { accessSecret?: string | null; refreshSecret?: string | null }): void {
  const nextAccess = String(secrets.accessSecret || '').trim();
  const nextRefresh = String(secrets.refreshSecret || '').trim();
  if (nextAccess.length >= 32) {
    persistedAccessSecret = nextAccess;
  }
  if (nextRefresh.length >= 32 && nextRefresh !== nextAccess) {
    persistedRefreshSecret = nextRefresh;
  }
}

export function validateAuthConfiguration(): { accessSecret: string; refreshSecret: string } {
  const envAccess = String(process.env.JWT_ACCESS_SECRET || '').trim();
  const envRefresh = String(process.env.JWT_REFRESH_SECRET || '').trim();

  let accessSecret = envAccess.length >= 32 ? envAccess : (persistedAccessSecret || '');
  let refreshSecret =
    envRefresh.length >= 32 && envRefresh !== accessSecret
      ? envRefresh
      : persistedRefreshSecret && persistedRefreshSecret !== accessSecret
        ? persistedRefreshSecret
        : '';

  if (!accessSecret) {
    if (!ephemeralAccessSecret) {
      ephemeralAccessSecret = crypto.randomBytes(32).toString('hex');
    }
    accessSecret = ephemeralAccessSecret;
  }
  if (!refreshSecret) {
    if (!ephemeralRefreshSecret) {
      ephemeralRefreshSecret = crypto.randomBytes(32).toString('hex');
    }
    refreshSecret = ephemeralRefreshSecret;
  }

  if (!envAccess && !persistedAccessSecret && !devNoticeLogged) {
    devNoticeLogged = true;
    console.warn(
      '[Auth] JWT_ACCESS_SECRET / JWT_REFRESH_SECRET not set in environment; waiting for Cloud SQL persisted secrets or using in-memory secrets.'
    );
  }

  return { accessSecret, refreshSecret };
}

function sha256Token(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

interface AccessJwtPayload {
  sub: string;
  role: string;
  actorType: ActorType;
  sid: string;
  tv: number;
  iat: number;
  exp: number;
}

export function signAccessJwt(payload: Omit<AccessJwtPayload, 'iat' | 'exp'>): string {
  const { accessSecret } = validateAuthConfiguration();
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: AccessJwtPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ACCESS_TOKEN_TTL_SEC,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = crypto.createHmac('sha256', accessSecret).update(signingInput).digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export function verifyAccessJwt(token: string): AccessJwtPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const { accessSecret } = validateAuthConfiguration();
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', accessSecret).update(signingInput).digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: string; typ?: string };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as AccessJwtPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.role || !payload.actorType || !payload.sid) return null;
    if (typeof payload.exp !== 'number' || nowSec >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(req: Pick<IncomingMessage, 'headers'>): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    try {
      result[name] = decodeURIComponent(rawVal);
    } catch {
      result[name] = rawVal;
    }
  }
  return result;
}

function isSecureCookieRequest(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  if (req.secure) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return forwardedProto === 'https';
}

function buildCookieString(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

export function setAuthCookies(req: Request, res: Response, accessToken: string, refreshToken: string): void {
  const secure = isSecureCookieRequest(req);
  res.append('Set-Cookie', buildCookieString(ACCESS_COOKIE_NAME, accessToken, ACCESS_TOKEN_TTL_SEC, secure));
  res.append('Set-Cookie', buildCookieString(REFRESH_COOKIE_NAME, refreshToken, REFRESH_TOKEN_TTL_SEC, secure));
}

export function clearAuthCookies(req: Request, res: Response): void {
  const secure = isSecureCookieRequest(req);
  res.append('Set-Cookie', buildCookieString(ACCESS_COOKIE_NAME, '', 0, secure));
  res.append('Set-Cookie', buildCookieString(REFRESH_COOKIE_NAME, '', 0, secure));
}

export function extractAccessToken(req: Request): string | null {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req);
  if (cookies[ACCESS_COOKIE_NAME]) return cookies[ACCESS_COOKIE_NAME];
  return null;
}

export function extractRefreshToken(req: Request): string | null {
  const cookies = parseCookies(req);
  if (cookies[REFRESH_COOKIE_NAME]) return cookies[REFRESH_COOKIE_NAME];
  const bodyToken = (req.body as { refresh_token?: unknown } | undefined)?.refresh_token;
  if (typeof bodyToken === 'string' && bodyToken.trim()) return bodyToken.trim();
  const headerToken = req.headers['x-refresh-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  return null;
}

interface LoadedActor {
  id: string;
  role: string;
  actorType: ActorType;
  fullName: string;
  email: string | null;
  roleNameAr?: string;
  roleNameEn?: string;
  tokenVersion: number;
  permissions: string[];
  profile: Record<string, unknown>;
}

export function loadLiveActor(userId: string, userRole: string): LoadedActor | null {
  if ((ALL_ADMIN_ROLES as readonly string[]).includes(userRole)) {
    const row = db
      .prepare(
        `SELECT a.id, a.email, a.full_name, a.role_code, a.custom_permissions_json, a.is_active, a.token_version, a.last_login_at, a.created_at,
                r.name_ar as role_name_ar, r.name_en as role_name_en, r.permissions_json
         FROM admin_users a
         JOIN roles r ON r.code = a.role_code
         WHERE a.id = ?`
      )
      .get(userId) as Record<string, unknown> | undefined;

    if (!row || Number(row.is_active) !== 1) return null;

    let permissions: string[] = [];
    if (row.custom_permissions_json && String(row.custom_permissions_json).trim().length > 0) {
      try {
        const parsed = JSON.parse(String(row.custom_permissions_json));
        if (Array.isArray(parsed)) permissions = parsed.map(String);
      } catch {
        permissions = [];
      }
    } else {
      try {
        const parsed = JSON.parse(String(row.permissions_json || '[]'));
        if (Array.isArray(parsed)) permissions = parsed.map(String);
      } catch {
        permissions = [];
      }
    }

    if (isAiOfficeRole(String(row.role_code))) {
      // Custom permissions can never widen the AI office operator role.
      permissions = [...aiOfficeRolePermissions(String(row.role_code))];
    }

    const delegatedServices = extractDelegatedServices(String(row.role_code), permissions);
    const profile = {
      id: String(row.id),
      email: String(row.email),
      full_name: String(row.full_name),
      role: String(row.role_code),
      actorType: 'admin' as const,
      role_name_ar: String(row.role_name_ar),
      role_name_en: String(row.role_name_en),
      permissions,
      delegated_services: delegatedServices,
      custom_permissions_json: row.custom_permissions_json ? String(row.custom_permissions_json) : null,
      is_active: true,
      last_login_at: row.last_login_at ? String(row.last_login_at) : null,
      created_at: String(row.created_at),
    };

    return {
      id: String(row.id),
      role: String(row.role_code),
      actorType: 'admin',
      fullName: String(row.full_name),
      email: String(row.email),
      roleNameAr: String(row.role_name_ar),
      roleNameEn: String(row.role_name_en),
      tokenVersion: Number(row.token_version || 0),
      permissions,
      profile,
    };
  }

  if (userRole === 'merchant') {
    const row = db.prepare('SELECT * FROM merchants WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (row.verification_status === 'suspended' || row.verification_status === 'rejected') return null;
    const { password_hash: _pw, ...safeRow } = row;
    const profile = {
      ...safeRow,
      is_email_verified: Boolean(row.is_email_verified),
      terms_accepted: Boolean(row.terms_accepted),
      supports_free_order: Boolean(row.supports_free_order),
      is_open_now: Boolean(row.is_open_now),
      is_open: Boolean(row.is_open_now),
      actorType: 'merchant' as const,
      role: 'merchant',
    };
    return {
      id: String(row.id),
      role: 'merchant',
      actorType: 'merchant',
      fullName: String(row.business_name_ar || ''),
      email: row.email ? String(row.email) : null,
      tokenVersion: Number(row.token_version || 0),
      permissions: [],
      profile,
    };
  }

  if (userRole === 'service_provider') {
    const row = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (String(row.approval_status || '') !== 'approved') return null;
    const { password_hash: _pw, ...safeRow } = row;
    const profile = {
      ...safeRow,
      account_type: 'service_provider',
      business_name_ar: String(row.display_name_ar || row.full_name || ''),
      owner_name: String(row.full_name || ''),
      is_available: Boolean(row.is_available),
      actorType: 'service_provider' as const,
      role: 'service_provider',
    };
    return {
      id: String(row.id),
      role: 'service_provider',
      actorType: 'service_provider',
      fullName: String(row.display_name_ar || row.full_name || ''),
      email: row.email ? String(row.email) : null,
      tokenVersion: Number(row.token_version || 0),
      permissions: [],
      profile,
    };
  }

  if (userRole === 'captain') {
    const row = db.prepare('SELECT * FROM captains WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (row.verification_status === 'suspended' || row.verification_status === 'rejected') return null;
    const docs = db
      .prepare('SELECT id, captain_id, doc_type, label_ar, review_status, expires_at, review_note FROM captain_documents WHERE captain_id = ?')
      .all(userId);
    const { password_hash: _pw, ...safeRow } = row;
    let allowedServices: string[] = [];
    try {
      const parsed = JSON.parse(String(row.allowed_services_json || '[]'));
      if (Array.isArray(parsed)) allowedServices = parsed.map(String);
    } catch {
      allowedServices = [];
    }
    const walletRow = db
      .prepare(
        `SELECT available_balance, is_frozen FROM wallets
         WHERE user_id = ?
         ORDER BY CASE WHEN owner_type = 'captain' THEN 0 ELSE 1 END, id ASC
         LIMIT 1`
      )
      .get(userId) as { available_balance?: number; is_frozen?: number } | undefined;
    const walletIsFrozen = Boolean(walletRow?.is_frozen);
    const walletBalance =
      walletRow && !walletIsFrozen ? Number(Number(walletRow.available_balance || 0).toFixed(2)) : 0;

    const profile = {
      ...safeRow,
      wallet_balance: walletBalance,
      wallet_is_frozen: walletIsFrozen,
      wallet_zero_blocked: walletBalance <= 0 || walletIsFrozen,
      is_eligible_for_rides: Boolean(row.is_eligible_for_rides),
      can_publish_private_travel: Boolean(Number(row.can_publish_private_travel || 0)),
      can_publish_public_travel: Boolean(Number(row.can_publish_public_travel || 0)),
      allowed_services: allowedServices,
      documents: docs,
      actorType: 'captain' as const,
      role: 'captain',
    };
    return {
      id: String(row.id),
      role: 'captain',
      actorType: 'captain',
      fullName: String(row.full_name || ''),
      email: null,
      tokenVersion: Number(row.token_version || 0),
      permissions: [],
      profile,
    };
  }

  if (userRole === 'customer') {
    const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    // Chat-moderation ban (أنس 2026-12-22): suspended or phone-banned
    // customers have no live session, whatever token they still hold.
    if (String(row.status || 'active') === 'suspended' || isPhoneBanned(row.phone)) return null;
    const profile = {
      ...row,
      is_email_verified: Boolean(row.is_email_verified),
      actorType: 'customer' as const,
      role: 'customer',
    };
    return {
      id: String(row.id),
      role: 'customer',
      actorType: 'customer',
      fullName: String(row.full_name || 'عميل اطلبها'),
      email: row.email ? String(row.email) : null,
      tokenVersion: Number(row.token_version || 0),
      permissions: [],
      profile,
    };
  }

  return null;
}

export interface IssuedTokens {
  sessionId: string;
  access_token: string;
  refresh_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

export function issueSessionForUser(
  req: Request,
  res: Response,
  params: {
    userId: string;
    role: string;
    actorType: ActorType;
    tokenVersion: number;
  }
): IssuedTokens {
  if (params.role === 'customer') {
    const row = db.prepare('SELECT phone, status FROM customers WHERE id = ?').get(params.userId) as
      | { phone?: string | null; status?: string | null }
      | undefined;
    if (row && (String(row.status || 'active') === 'suspended' || isPhoneBanned(row.phone))) {
      throw new Error('هذا الحساب موقوف ورقم الهاتف محظور من دخول منصة اطلبها');
    }
  }
  const sessionId = uid('ses');
  const rawRefreshToken = crypto.randomBytes(48).toString('base64url');
  const refreshHash = sha256Token(rawRefreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SEC * 1000).toISOString();
  const ip = req.ip || (req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : null);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300) || null;

  db.prepare(`
    INSERT INTO user_sessions (id, user_id, user_role, refresh_token_hash, expires_at, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(sessionId, params.userId, params.role, refreshHash, expiresAt, ip, ua);

  const accessToken = signAccessJwt({
    sub: params.userId,
    role: params.role,
    actorType: params.actorType,
    sid: sessionId,
    tv: params.tokenVersion,
  });

  setAuthCookies(req, res, accessToken, rawRefreshToken);

  return {
    sessionId,
    access_token: accessToken,
    refresh_token: rawRefreshToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SEC,
  };
}

export function rotateRefreshSession(
  req: Request,
  res: Response,
  rawRefreshToken: string
):
  | { ok: true; actor: LoadedActor; tokens: IssuedTokens }
  | { ok: false; status: number; code: string; error: string } {
  const tokenHash = sha256Token(rawRefreshToken);
  const session = db
    .prepare('SELECT * FROM user_sessions WHERE refresh_token_hash = ?')
    .get(tokenHash) as
    | {
        id: string;
        user_id: string;
        user_role: string;
        expires_at: string;
        revoked_at: string | null;
      }
    | undefined;

  if (!session) {
    clearAuthCookies(req, res);
    return {
      ok: false,
      status: 401,
      code: 'SESSION_NOT_FOUND',
      error: 'رمز التحديث غير صالح أو الجلسة غير موجودة',
    };
  }

  if (session.revoked_at) {
    clearAuthCookies(req, res);
    return {
      ok: false,
      status: 401,
      code: 'SESSION_REVOKED',
      error: 'تم إنهاء الجلسة مسبقًا، يرجى إعادة تسجيل الدخول',
    };
  }

  if (Date.parse(session.expires_at) <= Date.now()) {
    db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?").run(session.id);
    closeSocketsForSession(session.id, 4401, 'انتهت صلاحية الجلسة');
    clearAuthCookies(req, res);
    return {
      ok: false,
      status: 401,
      code: 'SESSION_EXPIRED',
      error: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول',
    };
  }

  const actor = loadLiveActor(session.user_id, session.user_role);
  if (!actor) {
    db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?").run(session.id);
    closeSocketsForSession(session.id, 4401, 'الحساب غير نشط');
    clearAuthCookies(req, res);
    return {
      ok: false,
      status: 401,
      code: 'ACCOUNT_INACTIVE',
      error: 'الحساب غير نشط أو غير موجود',
    };
  }

  // Sliding-window renewal on the same active session row:
  // Keeps explicit logout, password-reset revocation, and account suspension instant,
  // while preventing false-positive logouts when Android background push workers,
  // concurrent app tabs, or dropped mobile 4G responses refresh the same session.
  const nextExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SEC * 1000).toISOString();
  const ip =
    req.ip || (req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : null);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300) || null;

  db.prepare('UPDATE user_sessions SET expires_at = ?, ip_address = COALESCE(?, ip_address), user_agent = COALESCE(?, user_agent) WHERE id = ?').run(
    nextExpiresAt,
    ip,
    ua,
    session.id
  );

  const accessToken = signAccessJwt({
    sub: actor.id,
    role: actor.role,
    actorType: actor.actorType,
    sid: session.id,
    tv: actor.tokenVersion,
  });

  setAuthCookies(req, res, accessToken, rawRefreshToken);

  return {
    ok: true,
    actor,
    tokens: {
      sessionId: session.id,
      access_token: accessToken,
      refresh_token: rawRefreshToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SEC,
    },
  };
}

export function revokeCurrentSession(req: Request, res: Response): { revoked: boolean } {
  let revoked = false;
  const sessionIdsToClose = new Set<string>();
  const refreshToken = extractRefreshToken(req);
  if (refreshToken) {
    const hash = sha256Token(refreshToken);
    const matching = db
      .prepare('SELECT id FROM user_sessions WHERE refresh_token_hash = ?')
      .get(hash) as { id: string } | undefined;
    if (matching?.id) sessionIdsToClose.add(matching.id);
    const info = db
      .prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE refresh_token_hash = ? AND revoked_at IS NULL")
      .run(hash);
    if (info.changes > 0) revoked = true;
  }

  const accessToken = extractAccessToken(req);
  if (accessToken) {
    const payload = verifyAccessJwt(accessToken);
    if (payload?.sid) {
      sessionIdsToClose.add(payload.sid);
      const info = db
        .prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL")
        .run(payload.sid);
      if (info.changes > 0) revoked = true;
    }
  }

  for (const sid of sessionIdsToClose) {
    closeSocketsForSession(sid, 4401, 'تم تسجيل الخروج وإبطال الجلسة');
  }

  clearAuthCookies(req, res);
  return { revoked };
}

export function isAdminAuth(auth?: AuthContext | null): boolean {
  if (!auth) return false;
  return auth.actorType === 'admin' || (ALL_ADMIN_ROLES as readonly string[]).includes(auth.role);
}

export function hasAuthPermission(auth: AuthContext | null | undefined, ...requiredPermissions: string[]): boolean {
  if (!auth) return false;
  if (isAiOfficeRole(auth.role)) {
    const allowed = aiOfficeRolePermissions(auth.role);
    return requiredPermissions.some((perm) => allowed.includes(perm));
  }
  const perms = auth.permissions || [];
  if (perms.includes('*')) return true;
  return requiredPermissions.some((p) => perms.includes(p));
}

function resolveAuthFromToken(token: string | null): { auth: AuthContext; exp: number } | null {
  if (!token) return null;
  const payload = verifyAccessJwt(token);
  if (!payload) return null;

  const session = db
    .prepare('SELECT id, expires_at, revoked_at FROM user_sessions WHERE id = ? AND user_id = ?')
    .get(payload.sid, payload.sub) as
    | { id: string; expires_at: string; revoked_at: string | null }
    | undefined;

  if (!session || session.revoked_at || Date.parse(session.expires_at) <= Date.now()) {
    return null;
  }

  const actor = loadLiveActor(payload.sub, payload.role);
  if (!actor || actor.tokenVersion !== payload.tv) {
    return null;
  }

  return {
    auth: {
      id: actor.id,
      role: actor.role,
      actorType: actor.actorType,
      sessionId: session.id,
      fullName: actor.fullName,
      email: actor.email,
      roleNameAr: actor.roleNameAr,
      roleNameEn: actor.roleNameEn,
      permissions: actor.permissions,
      profile: actor.profile,
    },
    exp: payload.exp,
  };
}

function isBearerAuthenticated(req: Request): boolean {
  const authHeader = String(req.headers.authorization || '').trim();
  return authHeader.toLowerCase().startsWith('bearer ') && authHeader.length > 7;
}

function verifyCookieCsrf(req: Request): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (isBearerAuthenticated(req)) return true;

  // Custom header set by the SPA (cannot be sent cross-site without explicit CORS preflight)
  const xrw = String(req.headers['x-requested-with'] || '').trim();
  if (xrw.length > 0) return true;

  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  const sourceUrl = originHeader || refererHeader;
  if (!sourceUrl) return true; // Non-browser API client

  try {
    const parsedSource = new URL(sourceUrl);
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const rawHost = forwardedHost || String(req.headers.host || '').trim();
    const expectedHost = rawHost.split(':')[0].toLowerCase();
    const sourceHost = parsedSource.hostname.toLowerCase();
    if (expectedHost && sourceHost === expectedHost) return true;
    const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
    if (localHosts.has(sourceHost) && localHosts.has(expectedHost)) return true;
    return false;
  } catch {
    return false;
  }
}

export function optionalAuth(req: Request): AuthContext | null {
  if (req.auth) return req.auth;
  const token = extractAccessToken(req);
  const resolved = resolveAuthFromToken(token);
  if (resolved) {
    req.auth = resolved.auth;
    return resolved.auth;
  }
  return null;
}

// ---------- AI office daily-operations guard ----------
// Central enforcement for the six AI office roles. Reads are open within
// each role's scope (see AI_OFFICE_READ_RESTRICTIONS)
// (except bulk export / cloud vault / system settings below). Writes are
// default-deny: only the explicit method+path allowlist passes, some entries
// with body restrictions so a shared endpoint cannot be used for the
// sensitive fields it also accepts (prices, commission, verification, money).
// Offers/coupons/deals, price/discount changes and promotional broadcasts are
// owner-order-only and deliberately absent from the allowlist.
// Any authenticated route that resolves the actor through requireAuth /
// requireStrictAdminAuth is covered here; the two optionalAuth-based gates
// (allowAnyUserOrGuest in server.ts, attachOptionalAuth in
// merchantOnboarding.ts) call enforceAiOfficeOperatorGuard explicitly.
// Login/refresh/logout do not use requireAuth, so the office account can
// still sign in and out.

const AI_OFFICE_READ_RESTRICTIONS: Array<{ prefix: string; roles: readonly AiOfficeRole[] }> = [
  { prefix: '/api/admin/activity', roles: ['ai_office_manager'] },
  { prefix: '/api/finance', roles: ['ai_office_manager', 'ai_finance'] },
  { prefix: '/api/admin/captain-wallets', roles: ['ai_office_manager', 'ai_finance'] },
  { prefix: '/api/admin/customers', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support'] },
  { prefix: '/api/support', roles: ['ai_office_manager', 'ai_customer_support'] },
  { prefix: '/api/complaints', roles: ['ai_office_manager', 'ai_customer_support'] },
];

const AI_OFFICE_OPERATOR_SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// GET endpoints that stay blocked even though they are reads: bulk export and
// the cloud vault / system settings. requireStrictAdminAuth already rejects
// the operator for cloud-sync; this list also covers the optionalAuth-based
// report export download.
const AI_OFFICE_OPERATOR_BLOCKED_GET_PREFIXES = [
  '/api/admin/cloud-sync',
  '/api/admin/reports/export.xlsx',
  '/api/admin/reports/export-link',
  '/api/admin/system/settings',
];

// Keys stripped from every JSON response served to the operator, wherever
// they appear (captain/merchant rows are returned with SELECT * in several
// places, so national IDs and payout accounts would otherwise leak).
const AI_OFFICE_OPERATOR_SENSITIVE_KEYS = new Set([
  'password_hash',
  'passwordhash',
  'national_id',
  'owner_national_id',
  'residence_id',
  'payout_account',
  'refresh_token_hash',
  'custom_permissions_json',
]);

function isSensitiveOperatorKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return (
    AI_OFFICE_OPERATOR_SENSITIVE_KEYS.has(normalized) ||
    normalized.endsWith('_secret') ||
    normalized.includes('service_account')
  );
}

export function scrubAiOfficeOperatorPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => scrubAiOfficeOperatorPayload(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveOperatorKey(key)) continue;
      out[key] = scrubAiOfficeOperatorPayload(entry);
    }
    return out;
  }
  return value;
}

export function isAiOfficeOperator(auth?: AuthContext | null): boolean {
  return Boolean(auth) && isAiOfficeRole(auth!.role);
}

type AiOfficeOperatorBodyRule = (body: Record<string, unknown>) => boolean;

interface AiOfficeOperatorAllowedWrite {
  method: string;
  // Which AI employee roles may execute this write (manager is in every list).
  roles: readonly AiOfficeRole[];
  // Express-style pattern; ':param' matches exactly one path segment.
  pattern: string;
  bodyRule?: AiOfficeOperatorBodyRule;
}

function bodyKeysSubset(allowedKeys: string[]): AiOfficeOperatorBodyRule {
  return (body) => {
    const keys = Object.keys(body);
    return keys.length > 0 && keys.every((key) => allowedKeys.includes(key));
  };
}

function bodyStatusNotIn(blockedStatuses: string[]): AiOfficeOperatorBodyRule {
  return (body) =>
    body.status === undefined || !blockedStatuses.includes(String(body.status).trim().toLowerCase());
}

function bodyStatusIn(allowedStatuses: string[]): AiOfficeOperatorBodyRule {
  return (body) => allowedStatuses.includes(String(body.status || '').trim().toLowerCase());
}

function chatAsAdminOnly(body: Record<string, unknown>): boolean {
  // The office replies as admin/support, never impersonating customer/captain.
  const senderRole = String(body.sender_role || '').trim().toLowerCase();
  return senderRole === '' || senderRole === 'admin';
}

export const AI_OFFICE_OPERATOR_ALLOWED_WRITES: AiOfficeOperatorAllowedWrite[] = [
  // Orders & dispatch (محمود): assign/reassign, normal status flow, notes.
  // No subtotal (money) edits; no delivered/completed/cancelled/refunded/
  // rejected transitions (those trigger commissions/refunds — owner/human).
  { method: 'POST', pattern: '/api/admin/orders/:id/assign', roles: ['ai_office_manager', 'ai_orders_captains'], },
  {
    method: 'PATCH',
    pattern: '/api/admin/orders/:id',
    roles: ['ai_office_manager', 'ai_orders_captains'],
    bodyRule: (body) =>
      !('subtotal' in body) &&
      bodyStatusNotIn(['delivered', 'completed', 'cancelled', 'refunded', 'rejected'])(body),
  },
  // Captains: availability only — never verification, eligibility, services
  // or cash limit, which share this endpoint.
  {
    method: 'PATCH',
    pattern: '/api/captains/:id/status',
    roles: ['ai_office_manager', 'ai_orders_captains'],
    bodyRule: (body) =>
      bodyKeysSubset(['availability_status'])(body) &&
      ['available', 'offline', 'busy'].includes(String(body.availability_status || '').trim()),
  },
  // Trips/rides daily ops: assign preferred captain, cancel with reason,
  // reply in trip chat. Finishing a trip / fare edits stay blocked (money).
  { method: 'PATCH', pattern: '/api/trips/:id/captain', roles: ['ai_office_manager', 'ai_orders_captains'], },
  { method: 'POST', pattern: '/api/trips/:id/cancel', roles: ['ai_office_manager', 'ai_orders_captains'], },
  { method: 'POST', pattern: '/api/rides/:id/chat', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support'], bodyRule: chatAsAdminOnly },
  // Cargo moves: progress statuses only. 'delivered' deducts the captain
  // wallet commission and 'cancelled' ends the job — both stay human/owner.
  // Captain assignment for cargo is owner-reserved in the handler itself.
  {
    method: 'PATCH',
    pattern: '/api/cargo-moves/:id/status',
    roles: ['ai_office_manager', 'ai_orders_captains'],
    bodyRule: bodyStatusIn(['pending', 'captain_assigned', 'driver_on_the_way', 'loading', 'in_transit']),
  },
  // Home services: assign provider, progress statuses. No quoted/final price
  // edits; completed/cancelled stay human (final price + commission).
  { method: 'PATCH', pattern: '/api/admin/home-services/requests/:id/assign', roles: ['ai_office_manager', 'ai_orders_captains'], },
  {
    method: 'PATCH',
    pattern: '/api/home-services/requests/:id/status',
    roles: ['ai_office_manager', 'ai_orders_captains'],
    bodyRule: (body) =>
      !('quoted_price' in body) &&
      !('final_price' in body) &&
      bodyStatusNotIn(['completed', 'cancelled'])(body),
  },
  // Chat moderation (شادي/سارة, أنس 2026-12-22 permanent rule): firm
  // enforcement of chat violations — warn, suspend provider, and on a
  // customer's third violation delete + phone-ban. The handler itself
  // verifies the message/offender, so this cannot be aimed elsewhere.
  {
    method: 'POST',
    pattern: '/api/admin/home-services/requests/:id/chat-moderation/enforce',
    roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support'],
    bodyRule: bodyKeysSubset(['offender_role', 'message_id', 'category', 'evidence']),
  },
  // Support & complaints (سارة): reply, resolve/close, escalate.
  { method: 'POST', pattern: '/api/orders/:id/chat', roles: ['ai_office_manager', 'ai_customer_support'], bodyRule: chatAsAdminOnly },
  { method: 'PATCH', pattern: '/api/complaints/:id', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'POST', pattern: '/api/admin/support/complaints/:id/escalate', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'POST', pattern: '/api/support/tickets', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'PATCH', pattern: '/api/support/tickets/:id', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'POST', pattern: '/api/support/tickets/:id/messages', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'PATCH', pattern: '/api/admin/rides/disputes/:id', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'PATCH', pattern: '/api/admin/review-reports/:id', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'PATCH', pattern: '/api/admin/store-reviews/:type/:id/moderate', roles: ['ai_office_manager', 'ai_customer_support'], },
  { method: 'PATCH', pattern: '/api/market/:id/moderate', roles: ['ai_office_manager', 'ai_customer_support'], },
  // Reply to a captain in wallet chat (message only; credit/reject/settle
  // endpoints stay blocked).
  { method: 'POST', pattern: '/api/admin/captain-wallets/:captainId/chat', roles: ['ai_office_manager', 'ai_finance'], },
  // Merchants & products (عمر): open/closed toggle, availability and stock
  // only — never prices, sale prices, offers, commission or verification,
  // which share these endpoints. Offers/coupons are owner-order-only.
  {
    method: 'PATCH',
    pattern: '/api/products/:id',
    roles: ['ai_office_manager', 'ai_partnerships'],
    bodyRule: bodyKeysSubset(['is_available', 'stock_quantity', 'low_stock_threshold']),
  },
  {
    method: 'PATCH',
    pattern: '/api/merchants/:id',
    roles: ['ai_office_manager', 'ai_partnerships'],
    bodyRule: bodyKeysSubset(['is_open_now', 'is_open']),
  },
  // Notifications: targeted operational/service messages to one recipient
  // only. Promotional category and any broadcast stay owner-order-only.
  {
    method: 'POST',
    pattern: '/api/notifications',
    roles: ['ai_office_manager', 'ai_customer_support'],
    bodyRule: (body) => {
      const recipient = body.recipient_id;
      const category = String(body.category || 'operational').trim().toLowerCase();
      return (
        (typeof recipient === 'string' ? recipient.trim() !== '' : Boolean(recipient)) &&
        ['operational', 'alert', 'compliance'].includes(category)
      );
    },
  },
  // Admin tasks & alerts (جمعة): create/update/complete tasks, ack/resolve/
  // escalate alerts. Task reassignment stays super-admin (handler-enforced).
  { method: 'POST', pattern: '/api/admin/tasks', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support', 'ai_marketing', 'ai_finance', 'ai_partnerships'], },
  { method: 'PATCH', pattern: '/api/admin/tasks/:id', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support', 'ai_marketing', 'ai_finance', 'ai_partnerships'], },
  { method: 'POST', pattern: '/api/admin/alerts/:id/ack', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support'], },
  { method: 'POST', pattern: '/api/admin/alerts/:id/resolve', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support'], },
  { method: 'POST', pattern: '/api/admin/alerts/:id/escalate', roles: ['ai_office_manager', 'ai_orders_captains', 'ai_customer_support'], },
];

function aiOfficeOperatorPatternMatches(pattern: string, path: string): boolean {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every((part, index) => part.startsWith(':') || part === pathParts[index]);
}

export function isAiOfficeOperatorWriteAllowed(
  method: string,
  path: string,
  body?: unknown,
  role?: string | null
): boolean {
  const normalizedMethod = String(method || '').toUpperCase();
  const normalizedPath = String(path || '').split('?')[0];
  const safeBody =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  return AI_OFFICE_OPERATOR_ALLOWED_WRITES.some(
    (entry) =>
      entry.method === normalizedMethod &&
      isAiOfficeRole(role) &&
      entry.roles.includes(role) &&
      aiOfficeOperatorPatternMatches(entry.pattern, normalizedPath) &&
      (!entry.bodyRule || entry.bodyRule(safeBody))
  );
}

export function isAiOfficeOperatorRequestBlocked(
  auth: AuthContext | null | undefined,
  method: string,
  path: string,
  body?: unknown
): boolean {
  if (!isAiOfficeOperator(auth)) return false;
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const normalizedPath = String(path || '').split('?')[0];
  if (AI_OFFICE_OPERATOR_SAFE_METHODS.has(normalizedMethod)) {
    if (
      AI_OFFICE_OPERATOR_BLOCKED_GET_PREFIXES.some(
        (prefix) => normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)
      )
    ) {
      return true;
    }
    // Scoped reads: sensitive areas stay with the employees who need them.
    // (Many other admin GETs are role-membership gated in the platform
    // itself; writes remain the strictly allowlisted part.)
    return AI_OFFICE_READ_RESTRICTIONS.some(
      (restriction) =>
        (normalizedPath === restriction.prefix ||
          normalizedPath.startsWith(`${restriction.prefix}/`)) &&
        !(restriction.roles as readonly string[]).includes(auth!.role)
    );
  }
  // Default-deny: DELETE and every non-allowlisted write are blocked.
  return !isAiOfficeOperatorWriteAllowed(normalizedMethod, normalizedPath, body, auth!.role);
}

// Returns true when the request was blocked and the response already sent.
export function enforceAiOfficeOperatorGuard(req: Request, res: Response): boolean {
  const auth = req.auth;
  if (!isAiOfficeOperator(auth)) return false;
  if (isAiOfficeOperatorRequestBlocked(auth, req.method, req.path || req.url, req.body)) {
    res.status(403).json({
      error: 'حساب فريق AI صلاحياته تشغيل يومي محددة، وهذا الإجراء خارج صلاحياته أو بأمر المالك فقط',
      code: 'AI_OFFICE_OPERATOR_FORBIDDEN',
    });
    return true;
  }
  // Strip sensitive fields from JSON responses for this role.
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => originalJson(scrubAiOfficeOperatorPayload(body))) as Response['json'];
  return false;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractAccessToken(req);
  const resolved = resolveAuthFromToken(token);
  if (!resolved) {
    return res.status(401).json({ error: 'يجب تسجيل الدخول للوصول إلى هذا المورد' });
  }
  if (!verifyCookieCsrf(req)) {
    return res.status(403).json({ error: 'تم رفض الطلب لعدم تطابق مصدر الجلسة' });
  }
  req.auth = resolved.auth;
  if (enforceAiOfficeOperatorGuard(req, res)) return;
  return next();
}

export function requireStrictAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractAccessToken(req);
  const resolved = resolveAuthFromToken(token);
  if (!resolved) {
    return res.status(401).json({ error: 'يجب تسجيل الدخول بحساب الإدارة للوصول إلى الخزنة السحابية' });
  }
  if (
    resolved.auth.actorType !== 'admin' ||
    !(ALL_ADMIN_ROLES as readonly string[]).includes(resolved.auth.role) ||
    isAiOfficeRole(resolved.auth.role)
  ) {
    return res.status(403).json({ error: 'ليس لديك صلاحية الإدارة للوصول إلى الخزنة السحابية' });
  }
  if (!verifyCookieCsrf(req)) {
    return res.status(403).json({ error: 'تم رفض الطلب لعدم تطابق مصدر الجلسة' });
  }
  req.auth = resolved.auth;
  next();
}

export function requireRole(...allowedRoles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'يجب تسجيل الدخول أولًا' });
    }
    if (!allowedRoles.includes(req.auth.role)) {
      return res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء' });
    }
    next();
  };
}

export function requirePermission(...requiredPermissions: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'يجب تسجيل الدخول أولًا' });
    }
    const perms = req.auth.permissions || [];
    if (perms.includes('*')) {
      return next();
    }
    if (requiredPermissions.some((p) => perms.includes(p))) {
      return next();
    }
    return res.status(403).json({ error: 'صلاحيات دورك الوظيفي لا تسمح بتنفيذ هذا الإجراء' });
  };
}

export function requireOwnership(
  resolveOwnerId: (req: Request) => string | null | undefined | Promise<string | null | undefined>,
  options?: { allowRoles?: string[]; notFoundMessage?: string }
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'يجب تسجيل الدخول أولًا' });
    }
    if (options?.allowRoles && options.allowRoles.includes(req.auth.role)) {
      return next();
    }
    try {
      const ownerId = await resolveOwnerId(req);
      if (!ownerId) {
        return res.status(404).json({ error: options?.notFoundMessage || 'المورد غير موجود' });
      }
      if (String(ownerId) !== String(req.auth.id)) {
        return res.status(403).json({ error: 'غير مصرح لك بالوصول إلى بيانات مستخدم آخر' });
      }
      return next();
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message || 'خطأ أثناء التحقق من الملكية' });
    }
  };
}

// ---------- WebSocket Session Authentication & Revocation Registry ----------
interface TrackedWsEntry {
  ws: WebSocket;
  exp: number;
}

const sessionWebSockets = new Map<string, Set<TrackedWsEntry>>();

export function registerSessionWebSocket(sessionId: string, exp: number, ws: WebSocket): void {
  if (sessionId.startsWith('portal_ctx_') || sessionId === 'guest_session') return;
  let set = sessionWebSockets.get(sessionId);
  if (!set) {
    set = new Set();
    sessionWebSockets.set(sessionId, set);
  }
  const entry: TrackedWsEntry = { ws, exp };
  set.add(entry);
  ws.on('close', () => {
    const existing = sessionWebSockets.get(sessionId);
    if (existing) {
      existing.delete(entry);
      if (existing.size === 0) sessionWebSockets.delete(sessionId);
    }
  });
}

export function closeSocketsForSession(sessionId: string, code = 4401, reason = 'تم إنهاء الجلسة'): void {
  const entries = sessionWebSockets.get(sessionId);
  if (!entries) return;
  for (const entry of Array.from(entries)) {
    try {
      entry.ws.close(code, reason);
    } catch {
      try {
        entry.ws.terminate();
      } catch {
        // ignore
      }
    }
  }
  sessionWebSockets.delete(sessionId);
}

const wsExpirySweepTimer = setInterval(() => {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [sid, entries] of sessionWebSockets.entries()) {
    const sessionRow = db
      .prepare('SELECT revoked_at, expires_at FROM user_sessions WHERE id = ?')
      .get(sid) as { revoked_at: string | null; expires_at: string } | undefined;
    const sessionDead = !sessionRow || Boolean(sessionRow.revoked_at) || Date.parse(sessionRow.expires_at) <= Date.now();
    for (const entry of Array.from(entries)) {
      if (sessionDead || nowSec >= entry.exp) {
        try {
          entry.ws.close(4401, 'انتهت صلاحية الجلسة');
        } catch {
          try {
            entry.ws.terminate();
          } catch {
            // ignore
          }
        }
        entries.delete(entry);
      }
    }
    if (entries.size === 0) {
      sessionWebSockets.delete(sid);
    }
  }
}, 15_000);
wsExpirySweepTimer.unref();

function isAllowedWsOrigin(req: IncomingMessage): boolean {
  const originHeader = String(req.headers.origin || '').trim();
  if (!originHeader) {
    return true;
  }
  try {
    const parsedOrigin = new URL(originHeader);
    const reqHost = String(req.headers.host || '').split(':')[0].toLowerCase();
    const originHost = parsedOrigin.hostname.toLowerCase();
    if (reqHost && originHost === reqHost) return true;
    const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
    if (localHosts.has(originHost) && localHosts.has(reqHost)) return true;
    const extraAllowed = String(process.env.ALLOWED_WS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (extraAllowed.includes(originHeader.toLowerCase()) || extraAllowed.includes(originHost)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function authenticateWsUpgrade(
  req: IncomingMessage,
  urlObj: URL
):
  | { ok: true; auth: AuthContext; exp: number }
  | { ok: false; status: number; error: string } {
  if (!isAllowedWsOrigin(req)) {
    return { ok: false, status: 403, error: 'مصدر الاتصال غير مسموح به' };
  }

  let token: string | null = null;
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    token = authHeader.slice(7).trim() || null;
  }

  if (!token) {
    const protoHeader = String(req.headers['sec-websocket-protocol'] || '');
    for (const part of protoHeader.split(',')) {
      const trimmed = part.trim();
      if (trimmed.toLowerCase().startsWith('bearer.')) {
        token = trimmed.slice(7).trim() || null;
        if (token) break;
      }
    }
  }

  if (!token) {
    const cookies = parseCookies(req);
    if (cookies[ACCESS_COOKIE_NAME]) {
      token = cookies[ACCESS_COOKIE_NAME];
    }
  }

  if (!token) {
    const queryToken = String(urlObj.searchParams.get('token') || '').trim();
    if (queryToken) {
      token = queryToken;
    }
  }

  const resolved = resolveAuthFromToken(token);
  if (!resolved) {
    return { ok: false, status: 401, error: 'يجب تسجيل الدخول للاتصال المباشر' };
  }

  const wsChannel = String(urlObj.searchParams.get('channel') || '').trim();
  if (wsChannel === 'admin' && !isAdminAuth(resolved.auth)) {
    return { ok: false, status: 403, error: 'قناة الإدارة مخصصة لحسابات الإدارة فقط' };
  }

  return { ok: true, auth: resolved.auth, exp: resolved.exp };
}
