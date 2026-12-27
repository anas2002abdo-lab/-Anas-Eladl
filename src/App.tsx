import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Car,
  CheckCircle2,
  ChefHat,
  Cloud,
  Download,
  FileSpreadsheet,
  Gift,
  ImagePlus,
  Languages,
  Layers,
  LogOut,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquare,
  Nfc,
  Package,
  Pencil,
  Pill,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Smartphone,
  Star,
  Store,
  Trash2,
  Truck,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from './lib/api.ts';
import { AccountDeletionModal } from './components/AccountDeletionModal.tsx';
import { resolveActivityProfile } from './shared/merchantActivities.ts';
const AdminLoginPortal = React.lazy(() => import('./components/AdminLoginPortal.tsx').then((m) => ({ default: m.AdminLoginPortal })));
const AdminOnboardingReviewSection = React.lazy(() => import('./components/AdminOnboardingReviewSection.tsx').then((m) => ({ default: m.AdminOnboardingReviewSection })));
const MerchantActivityWorkspace = React.lazy(() => import('./components/MerchantActivityWorkspace.tsx').then((m) => ({ default: m.MerchantActivityWorkspace })));
const MerchantAuthPortal = React.lazy(() => import('./components/MerchantAuthPortal.tsx').then((m) => ({ default: m.MerchantAuthPortal })));
const MerchantMasterLinkPanel = React.lazy(() => import('./components/MerchantMasterLinkPanel.tsx').then((m) => ({ default: m.MerchantMasterLinkPanel })));
const MerchantStoreOrdersView = React.lazy(() => import('./components/MerchantStoreOrdersView.tsx').then((m) => ({ default: m.MerchantStoreOrdersView })));
const OverviewSection = React.lazy(() => import('./components/OverviewSection.tsx').then((m) => ({ default: m.OverviewSection })));
const ServicesZonesSection = React.lazy(() => import('./components/ServicesZonesSection.tsx').then((m) => ({ default: m.ServicesZonesSection })));
const PricingDispatchSection = React.lazy(() => import('./components/PricingDispatchSection.tsx').then((m) => ({ default: m.PricingDispatchSection })));
const CaptainsKycSection = React.lazy(() => import('./components/CaptainsKycSection.tsx').then((m) => ({ default: m.CaptainsKycSection })));
const MerchantsOrdersSection = React.lazy(() => import('./components/MerchantsOrdersSection.tsx').then((m) => ({ default: m.MerchantsOrdersSection })));
const CustomersSection = React.lazy(() => import('./components/CustomersSection.tsx').then((m) => ({ default: m.CustomersSection })));
const SupportCenterSection = React.lazy(() => import('./components/SupportCenterSection.tsx').then((m) => ({ default: m.SupportCenterSection })));
const CatalogSection = React.lazy(() => import('./components/CatalogSection.tsx').then((m) => ({ default: m.CatalogSection })));
const RapidPricingSection = React.lazy(() => import('./components/RapidPricingSection.tsx').then((m) => ({ default: m.RapidPricingSection })));
const MasterCatalogAdminSection = React.lazy(() => import('./components/MasterCatalogAdminSection.tsx').then((m) => ({ default: m.MasterCatalogAdminSection })));
const InvoiceDesignSection = React.lazy(() => import('./components/InvoiceDesignSection.tsx').then((m) => ({ default: m.InvoiceDesignSection })));
const MarketFinanceSection = React.lazy(() => import('./components/MarketFinanceSection.tsx').then((m) => ({ default: m.MarketFinanceSection })));
const GovernanceAuditSection = React.lazy(() => import('./components/GovernanceAuditSection.tsx').then((m) => ({ default: m.GovernanceAuditSection })));
const NotificationsSection = React.lazy(() => import('./components/NotificationsSection.tsx').then((m) => ({ default: m.NotificationsSection })));
import { CustomerMobilePreview } from './components/CustomerMobilePreview.tsx';
const CaptainMobilePreview = React.lazy(() => import('./components/CaptainMobilePreview.tsx').then((m) => ({ default: m.CaptainMobilePreview })));
const RidesManagementSection = React.lazy(() => import('./components/RidesManagementSection.tsx').then((m) => ({ default: m.RidesManagementSection })));
const ParcelsCargoSection = React.lazy(() => import('./components/ParcelsCargoSection.tsx').then((m) => ({ default: m.ParcelsCargoSection })));
const HomeServicesAdminSection = React.lazy(() => import('./components/HomeServicesAdminSection.tsx').then((m) => ({ default: m.HomeServicesAdminSection })));
const CloudDatabaseSection = React.lazy(() => import('./components/CloudDatabaseSection.tsx').then((m) => ({ default: m.CloudDatabaseSection })));
const PublicStoreWebPage = React.lazy(() => import('./components/PublicStoreWebPage.tsx').then((m) => ({ default: m.PublicStoreWebPage })));
const StoreReviewsAdminSection = React.lazy(() => import('./components/StoreReviewsAdminSection.tsx').then((m) => ({ default: m.StoreReviewsAdminSection })));
const AdminRecipesSection = React.lazy(() => import('./components/AdminRecipesSection.tsx').then((m) => ({ default: m.AdminRecipesSection })));
const AdminRewardsSection = React.lazy(() => import('./components/AdminRewardsSection.tsx').then((m) => ({ default: m.AdminRewardsSection })));
const AdminAutoChatConfigSection = React.lazy(() => import('./components/AdminAutoChatConfigSection.tsx').then((m) => ({ default: m.AdminAutoChatConfigSection })));
const AdminWhatsappSection = React.lazy(() => import('./components/AdminWhatsappSection.tsx').then((m) => ({ default: m.AdminWhatsappSection })));
const AdminNfcCardsSection = React.lazy(() => import('./components/AdminNfcCardsSection.tsx').then((m) => ({ default: m.AdminNfcCardsSection })));
const AdminDownloadBubbleSection = React.lazy(() => import('./components/AdminDownloadBubbleSection.tsx').then((m) => ({ default: m.AdminDownloadBubbleSection })));
const DownloadBubble = React.lazy(() => import('./components/DownloadBubble.tsx').then((m) => ({ default: m.DownloadBubble })));
const AdminDataTools = React.lazy(() => import('./components/AdminDataTools.tsx').then((m) => ({ default: m.AdminDataTools })));
const AdminMainCategoriesSection = React.lazy(() => import('./components/AdminMainCategoriesSection.tsx').then((m) => ({ default: m.AdminMainCategoriesSection })));
import { PWAInstallButton, OfflineIndicator } from './components/PWAInstallButton.tsx';
import type { User as FirebaseUser } from 'firebase/auth';
import type {
  CloudSyncProgress,
  CloudVaultMeta,
  ServerSyncStatus,
} from './lib/cloudVaultSync.ts';
// Firebase/cloud-vault code loads only inside the admin portal.
const cloudVault = () => import('./lib/cloudVaultSync.ts');
import type {
  AdminUserRecord,
  CaptainRecord,
  CategoryRecord,
  Language,
  MerchantRecord,
  OrderRecord,
  ServiceConfig,
  ServiceZone,
} from './shared/types.ts';

type PortalMode = 'admin' | 'merchant' | 'customer' | 'captain';

const MERCHANT_SESSION_KEY = 'otlobha_merchant_email_session';
export const ADMIN_SECRET_PATH = '/otlobha-ops-9482';

function normalizePathname(raw: string): string {
  const cleaned = raw.replace(/\/+$/, '');
  return cleaned === '' ? '/' : cleaned;
}

function isAdminSecretRoute(pathname: string): boolean {
  const norm = normalizePathname(pathname);
  return norm === ADMIN_SECRET_PATH || norm.startsWith(`${ADMIN_SECRET_PATH}/`);
}

function isCaptainRoute(pathname: string): boolean {
  const norm = normalizePathname(pathname);
  return norm === '/captain' || norm.startsWith('/captain/');
}

function isMerchantRoute(pathname: string, search: string): boolean {
  const norm = normalizePathname(pathname);
  if (norm === '/merchant' || norm.startsWith('/merchant/')) return true;
  const params = new URLSearchParams(search);
  return params.get('portal') === 'merchant';
}

function extractPublicStoreSlug(pathname: string, search: string): string | null {
  const storeMatch = pathname.match(/^\/store\/([^/?#]+)/);
  if (storeMatch?.[1]) return decodeURIComponent(storeMatch[1]);
  const params = new URLSearchParams(search);
  const qStore = params.get('store');
  return qStore ? qStore.trim() : null;
}

function AppInner() {
  const initialPathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const initialSearch = typeof window !== 'undefined' ? window.location.search : '';
  const [publicStoreSlug, setPublicStoreSlug] = useState<string | null>(() =>
    extractPublicStoreSlug(initialPathname, initialSearch)
  );
  const initialPortal: PortalMode = isAdminSecretRoute(initialPathname)
    ? 'admin'
    : isCaptainRoute(initialPathname)
    ? 'captain'
    : isMerchantRoute(initialPathname, initialSearch)
    ? 'merchant'
    : 'customer';
  const [lang, setLang] = useState<Language>('ar');
  const [portalMode, setPortalMode] = useState<PortalMode>(initialPortal);
  const portalModeRef = useRef<PortalMode>(initialPortal);
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [merchantSession, setMerchantSession] = useState<MerchantRecord | null>(() => {
    try {
      const raw = localStorage.getItem(MERCHANT_SESSION_KEY);
      return raw ? (JSON.parse(raw) as MerchantRecord) : null;
    } catch {
      return null;
    }
  });

  const [adminUser, setAdminUser] = useState<AdminUserRecord | null>(null);
  const adminUserRef = useRef<AdminUserRecord | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const authCheckingRef = useRef<boolean>(true);
  const [overview, setOverview] = useState<Record<string, number> | null>(null);
  const [services, setServices] = useState<ServiceConfig[]>([]);
  const [zones, setZones] = useState<ServiceZone[]>([]);
  const [captains, setCaptains] = useState<CaptainRecord[]>([]);
  const [merchants, setMerchants] = useState<MerchantRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);

  // Permanent Firebase Cloud Vault state
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [serverSyncStatus, setServerSyncStatus] = useState<ServerSyncStatus | null>(null);
  const [cloudVaultMeta, setCloudVaultMeta] = useState<CloudVaultMeta | null>(null);
  const [autoCloudSync, setAutoCloudSync] = useState<boolean>(false);
  const [cloudProgress, setCloudProgress] = useState<CloudSyncProgress>({
    phase: 'idle',
    message: '',
    processed: 0,
    total: 0,
  });
  const cloudSyncBusyRef = useRef(false);
  const [merchantDeleteModalOpen, setMerchantDeleteModalOpen] = useState(false);
  const [merchantProfileModalOpen, setMerchantProfileModalOpen] = useState(false);
  const [savingMerchantProfile, setSavingMerchantProfile] = useState(false);
  const [merchantProfileForm, setMerchantProfileForm] = useState({
    business_name_ar: '',
    business_name_en: '',
    branch_name: '',
    working_hours: '',
    description_ar: '',
    image_url: '',
    cover_image_url: '',
  });

  const isAr = lang === 'ar';

  useEffect(() => {
    adminUserRef.current = adminUser;
  }, [adminUser]);

  useEffect(() => {
    portalModeRef.current = portalMode;
  }, [portalMode]);

  // Enforce strict URL isolation: any tampered/unknown path redirects immediately back to '/' (Customer Storefront)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncLocation = () => {
      const path = window.location.pathname;
      const search = window.location.search;
      const hash = window.location.hash;
      const slug = extractPublicStoreSlug(path, search);
      if (slug) {
        setPublicStoreSlug(slug);
        setPortalMode('customer');
        return;
      }
      setPublicStoreSlug(null);
      if (isAdminSecretRoute(path)) {
        setPortalMode('admin');
        return;
      }
      if (isCaptainRoute(path)) {
        setPortalMode('captain');
        return;
      }
      if (isMerchantRoute(path, search)) {
        setPortalMode('merchant');
        return;
      }
      setPortalMode('customer');
      // Keep ?notify=<deepLink> from a Web Push tap; the customer view
      // reads it, opens the exact page, and clears it.
      const isNotifyDeepLink = new URLSearchParams(search).has('notify');
      if (path !== '/' || (search !== '' && !isNotifyDeepLink) || hash !== '') {
        window.history.replaceState({}, '', isNotifyDeepLink ? `/${search}` : '/');
      }
    };
    syncLocation();
    window.addEventListener('popstate', syncLocation);
    return () => window.removeEventListener('popstate', syncLocation);
  }, []);

  useEffect(() => {
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang, isAr]);

  useEffect(() => {
    if (portalMode !== 'captain') return;
    api.getZones().then((z) => setZones(z || [])).catch(() => {});
  }, [portalMode]);

  useEffect(() => {
    if (portalMode !== 'merchant') return;
    let active = true;
    setActiveTab((prev) => (prev === 'overview' ? 'orders' : prev));
    (async () => {
      try {
        const me = await api.getMe().catch(() => null);
        if (!active) return;
        let currentMerchant = merchantSession;
        if (me?.authenticated && me.user?.actorType === 'merchant') {
          currentMerchant = me.user as MerchantRecord;
          setMerchantSession(currentMerchant);
          try {
            localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(currentMerchant));
          } catch {
            // ignore
          }
        }
        await refreshCore(false, currentMerchant);
      } catch {
        // ignore
      }
    })();
    return () => {
      active = false;
    };
  }, [portalMode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isMerchantApp = portalMode === 'merchant';
    const isCaptainApp = portalMode === 'captain';
    document.title = isCaptainApp
      ? 'اطلبها كابتن – Otlobha Captain'
      : isMerchantApp
      ? 'اطلبها للتجار – Otlobha Merchant'
      : 'اطلبها – Otlobha';
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (manifestLink) {
      const targetHref = isMerchantApp ? '/manifest-merchant.webmanifest' : '/manifest.webmanifest';
      if (manifestLink.getAttribute('href') !== targetHref) {
        manifestLink.setAttribute('href', targetHref);
      }
    }
  }, [portalMode]);

  const notify = React.useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  }, []);

  const refreshCore = async (forceAdmin?: boolean, explicitMerchant?: MerchantRecord | null) => {
    const isAdmin = forceAdmin !== undefined ? forceAdmin : Boolean(adminUserRef.current);
    const activeMerchant = explicitMerchant !== undefined ? explicitMerchant : merchantSession;
    const merchantOrderOpts =
      portalMode === 'merchant' && activeMerchant?.id
        ? { merchantId: activeMerchant.id, scope: 'merchant' as const }
        : undefined;
    try {
      if (isAdmin && portalMode !== 'merchant') {
        const [ovRes, srvRes, znRes, capRes, merRes, ordRes, catsRes] = await Promise.allSettled([
          api.getOverview(),
          api.getServices(),
          api.getZones(),
          api.getCaptains(),
          api.getMerchants(false),
          api.getOrders(),
          api.getCategories(),
        ]);
        if (ovRes.status === 'fulfilled') setOverview(ovRes.value);
        if (srvRes.status === 'fulfilled') setServices(srvRes.value);
        if (znRes.status === 'fulfilled') setZones(znRes.value);
        if (capRes.status === 'fulfilled') setCaptains(capRes.value);
        if (merRes.status === 'fulfilled') {
          const mer = merRes.value;
          setMerchants(mer);
          setMerchantSession((prev) => {
            if (!prev) return null;
            const fresh = mer.find((m: MerchantRecord) => m.id === prev.id);
            if (!fresh) {
              try {
                localStorage.removeItem(MERCHANT_SESSION_KEY);
              } catch {
                // ignore
              }
              return null;
            }
            try {
              localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(fresh));
            } catch {
              // ignore
            }
            return fresh;
          });
        }
        if (ordRes.status === 'fulfilled') setOrders(ordRes.value);
        if (catsRes.status === 'fulfilled') setCategories(catsRes.value);
        return;
      }

      const [srvRes, znRes, merRes, ordRes, catsRes] = await Promise.allSettled([
        api.getServices(),
        api.getZones(),
        api.getMerchants(true),
        api.getOrders(merchantOrderOpts),
        api.getCategories(),
      ]);
      setOverview(null);
      setCaptains([]);
      if (srvRes.status === 'fulfilled') setServices(srvRes.value);
      if (znRes.status === 'fulfilled') setZones(znRes.value);
      if (merRes.status === 'fulfilled') setMerchants(merRes.value);
      if (ordRes.status === 'fulfilled') setOrders(ordRes.value);
      if (catsRes.status === 'fulfilled') setCategories(catsRes.value);
    } catch {
      // Transient network errors are swallowed cleanly to avoid unhandled rejections
    }
  };

  useEffect(() => {
    if (portalMode !== 'admin') return;
    if (authChecking) return;
    if (!adminUserRef.current) return;
    refreshCore().catch(() => {});
  }, [portalMode, authChecking]);

  // Subscribe to Firebase Auth state for the permanent Cloud Vault (Admin secret path only)
  useEffect(() => {
    if (portalMode !== 'admin') return;
    let unsub: (() => void) | undefined;
    let cancelled = false;
    void cloudVault().then((m) => {
      if (cancelled) return;
      unsub = m.subscribeFirebaseAuth((u) => {
        setFirebaseUser(u);
        setFirebaseAuthReady(true);
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [portalMode]);

  const refreshCloudSyncStatus = async (explicitUser?: FirebaseUser | null) => {
    if (!adminUserRef.current) return null;
    try {
      const srv = await (await cloudVault()).fetchServerSyncStatus();
      setServerSyncStatus(srv);
      const activeFbUser = explicitUser !== undefined ? explicitUser : firebaseUser;
      if (activeFbUser) {
        const meta = await (await cloudVault()).fetchCloudVaultMeta(activeFbUser);
        setCloudVaultMeta(meta);
        return { srv, meta };
      }
      setCloudVaultMeta(null);
      return { srv, meta: null };
    } catch (err) {
      console.warn('[CloudVault] Status check error:', err);
      return null;
    }
  };

  const handleCloudPushNow = async (silent = false) => {
    if (!firebaseUser || !adminUserRef.current || cloudSyncBusyRef.current) return;
    cloudSyncBusyRef.current = true;
    try {
      const result = await (await cloudVault()).pushAllToCloudVault(firebaseUser, setCloudProgress);
      setCloudVaultMeta(result.meta);
      const srv = await (await cloudVault()).fetchServerSyncStatus().catch(() => null);
      if (srv) setServerSyncStatus(srv);
      if (!silent) {
        notify(`تم حفظ ${result.syncedRecords.toLocaleString('ar-EG')} سجل في قاعدة البيانات السحابية الدائمة`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر الحفظ في قاعدة البيانات السحابية';
      setCloudProgress({ phase: 'error', message: msg, processed: 0, total: 0 });
      if (!silent) notify(msg);
    } finally {
      cloudSyncBusyRef.current = false;
    }
  };

  const handleCloudRestoreNow = async (silent = false) => {
    if (!firebaseUser || !adminUserRef.current || cloudSyncBusyRef.current) return;
    cloudSyncBusyRef.current = true;
    try {
      const res = await (await cloudVault()).restoreAllFromCloudVault(firebaseUser, setCloudProgress);
      await refreshCore(true);
      await refreshCloudSyncStatus(firebaseUser);
      if (!silent) {
        notify(`تمت استعادة ${res.totalRestored.toLocaleString('ar-EG')} سجل من السحابة بنجاح`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذرت الاستعادة من قاعدة البيانات السحابية';
      setCloudProgress({ phase: 'error', message: msg, processed: 0, total: 0 });
      if (!silent) notify(msg);
    } finally {
      cloudSyncBusyRef.current = false;
    }
  };

  const handleToggleAutoCloudSync = (enabled: boolean) => {
    setAutoCloudSync(enabled);
    try {
      localStorage.setItem('otlobha_auto_cloud_sync', enabled ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const handleSignInCloudGoogle = async () => {
    try {
      const u = await (await cloudVault()).signInFirebaseCloudVault();
      setFirebaseUser(u);
      notify(`تم ربط الخزنة السحابية الدائمة بحساب ${u.email || ''}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل الدخول عبر Google');
    }
  };

  const handleSignOutCloudGoogle = async () => {
    await (await cloudVault()).signOutFirebaseCloudVault();
    setFirebaseUser(null);
    setCloudVaultMeta(null);
    setCloudProgress({ phase: 'idle', message: '', processed: 0, total: 0 });
    notify('تم فصل ربط الخزنة السحابية');
  };

  // Manual Cloud Backup status fetch (only when admin opens the Cloud Backup tab; no automatic background push/restore)
  useEffect(() => {
    if (!adminUser || !firebaseAuthReady || activeTab !== 'cloud_db') return;
    void refreshCloudSyncStatus(firebaseUser);
  }, [adminUser, firebaseUser, firebaseAuthReady, activeTab]);

  useEffect(() => {
    if (portalMode === 'admin' && adminUserRef.current && (activeTab === 'captains' || activeTab === 'overview' || activeTab === 'orders')) {
      refreshCore(true).catch(() => {});
    }
  }, [activeTab, portalMode]);

  useEffect(() => {
    if (portalMode !== 'admin') {
      authCheckingRef.current = false;
      setAuthChecking(false);
      return;
    }
    let active = true;
    (async () => {
      try {
        const me = await api.getMe().catch(() => null);
        if (!active) return;
        if (me?.authenticated && me.user?.actorType === 'admin') {
          adminUserRef.current = me.user as AdminUserRecord;
          setAdminUser(me.user as AdminUserRecord);
          await refreshCore(true);
        } else {
          setAdminUser(null);
        }
      } catch {
        setAdminUser(null);
      } finally {
        if (active) {
          authCheckingRef.current = false;
          setAuthChecking(false);
        }
      }
    })();

    const onFocus = () => {
      if (authCheckingRef.current) return;
      if (portalModeRef.current !== 'admin' || !adminUserRef.current) return;
      refreshCore(true).catch(() => {});
    };
    window.addEventListener('focus', onFocus);

    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [portalMode]);

  const handleAdminLogout = async () => {
    await api.logoutSession().catch(() => {});
    adminUserRef.current = null;
    setAdminUser(null);
    setOverview(null);
    setCaptains([]);
    await refreshCore(false, null).catch(() => {});
    notify(isAr ? 'تم تسجيل الخروج من لوحة الإدارة' : 'Signed out from Admin Portal');
  };

  const handleQuickToggleService = async (key: string, nextEnabled: boolean) => {
    await api.updateService(key, { is_enabled: nextEnabled, reason: 'تبديل سريع من لوحة المؤشرات' });
    await refreshCore();
    notify(isAr ? 'تم تحديث حالة الخدمة في قاعدة البيانات' : 'Service status updated');
  };

  const merchantActivityProfile = merchantSession
    ? resolveActivityProfile(merchantSession.merchant_type, (merchantSession as any).activity_category)
    : null;

  const merchantPortalNavItems = (() => {
    if (!merchantSession || !merchantActivityProfile) return [];
    const cat = merchantActivityProfile.category;
    const ordersLabel =
      cat === 'restaurant_cafe'
        ? isAr
          ? 'طلبات المطبخ والوجبات'
          : 'Kitchen Orders'
        : cat === 'pharmacy'
        ? isAr
          ? 'الطلبات والروشتات'
          : 'Orders & Rx'
        : isAr
        ? 'طلبات متجري والفواتير'
        : 'Store Orders';

    const items = [
      { id: 'orders', label: ordersLabel, shortLabel: isAr ? 'الطلبات' : 'Orders', icon: Store },
    ];

    if (cat === 'restaurant_cafe') {
      items.push({
        id: 'merchant_menu',
        label: isAr ? 'قائمة الطعام والوجبات' : 'Menu & Meals',
        shortLabel: isAr ? 'المنيو' : 'Menu',
        icon: UtensilsCrossed,
      });
      items.push({
        id: 'catalog',
        label: isAr ? 'الأصناف والعروض' : 'Catalog & Offers',
        shortLabel: isAr ? 'الأصناف' : 'Catalog',
        icon: Package,
      });
    } else if (cat === 'pharmacy') {
      items.push({
        id: 'catalog',
        label: isAr ? 'الأدوية والمنتجات' : 'Pharmacy Products',
        shortLabel: isAr ? 'المنتجات' : 'Products',
        icon: Package,
      });
      items.push({
        id: 'merchant_regulatory',
        label: isAr ? 'التراخيص والروشتات' : 'Pharmacy Compliance',
        shortLabel: isAr ? 'التراخيص' : 'Compliance',
        icon: Pill,
      });
    } else {
      items.push({
        id: 'merchant_excel',
        label: isAr ? 'رفع Excel للإدارة للاعتماد' : 'Upload Excel for Approval',
        shortLabel: isAr ? 'Excel' : 'Excel',
        icon: FileSpreadsheet,
      });
      items.push({
        id: 'catalog',
        label: isAr ? 'المنتجات والأسعار والعروض' : 'Products & Offers',
        shortLabel: isAr ? 'المنتجات' : 'Products',
        icon: Package,
      });
    }

    items.push({
      id: 'merchant_staff',
      label: isAr ? 'فريق العمل والطيارون المخصصون' : 'Team & Dedicated Captains',
      shortLabel: isAr ? 'الفريق والطيارون' : 'Team & Captains',
      icon: Users,
    });
    return items;
  })();

  const navGroups =
    portalMode === 'admin' && adminUser
      ? [
          {
            groupLabel: isAr ? 'الرئيسية والتقارير' : 'Overview',
            items: [
              { id: 'overview', label: isAr ? 'لوحة المؤشرات' : 'Overview', icon: BarChart3 },
            ],
          },
          {
            groupLabel: isAr ? 'الكتالوج والمتجر' : 'Catalog & Storefront',
            items: [
              { id: 'main_categories', label: isAr ? 'الأقسام الرئيسية وربط المتاجر' : 'Main Categories & Store Links', icon: Layers },
              { id: 'master_catalog', label: isAr ? 'الكتالوج المركزي والمقارنة' : 'Master Catalog', icon: Layers },
              { id: 'catalog', label: isAr ? 'منتجات المتاجر والأقسام' : 'Store Products & Categories', icon: Package },
              { id: 'rapid_pricing', label: isAr ? 'التسعير السريع للمنتجات' : 'Rapid Product Pricing', icon: Zap },
              { id: 'recipes', label: isAr ? 'الوصفات الذكية' : 'Smart Recipes', icon: ChefHat },
              { id: 'rewards', label: isAr ? 'إدارة المكافآت (افتحها)' : 'Rewards Management', icon: Gift },
              { id: 'invoice_design', label: isAr ? 'تصميم فاتورة العميل' : 'Invoice Design', icon: Receipt },
            ],
          },
          {
            groupLabel: isAr ? 'التشغيل والعملاء' : 'Operations & Users',
            items: [
              { id: 'merchant_onboarding', label: isAr ? 'طلبات انضمام التجار' : 'Merchant Onboarding', icon: UserPlus },
              { id: 'orders', label: isAr ? 'التجار والصيدليات والطلبات' : 'Merchants & Orders', icon: Store },
              { id: 'store_reviews', label: isAr ? 'تقييمات المتاجر والرقابة' : 'Store Reviews & Moderation', icon: Star },
              { id: 'rides_management', label: isAr ? 'إدارة المشاوير' : 'Rides Management', icon: Car },
              { id: 'parcels_cargo', label: isAr ? 'اطلبها طرود وانقل أشيائك' : 'Parcels & Cargo Moving', icon: Package },
              { id: 'home_services', label: isAr ? 'اطلبها خدمات والصنايعية' : 'Home Services & Providers', icon: Wrench },
              { id: 'customers', label: isAr ? 'العملاء والمستخدمون' : 'Customers & Users', icon: Users },
              { id: 'captains', label: isAr ? 'الكباتن وتوثيق المركبات' : 'Captains & KYC', icon: Truck },
              { id: 'market', label: isAr ? 'إدارة السوق (C2C)' : 'Otlobha Market', icon: ShoppingBag },
              { id: 'support', label: isAr ? 'التواصل مع العملاء والدعم' : 'Customer Support', icon: MessageSquare },
              { id: 'auto_chat', label: isAr ? 'رسائل الشات التلقائية' : 'Auto Chat Messages', icon: MessageSquare },
              { id: 'notifications', label: isAr ? 'الإشعارات والحملات' : 'Push Notifications', icon: Bell },
              { id: 'whatsapp_alerts', label: isAr ? 'إشعارات الواتساب التلقائية' : 'WhatsApp Order Alerts', icon: MessageCircle },
              { id: 'nfc_cards', label: isAr ? 'كروت NFC' : 'NFC Cards', icon: Nfc },
              { id: 'download_bubble', label: isAr ? 'فقاعة تنزيل التطبيق' : 'App Download Bubble', icon: Download },
            ],
          },
          {
            groupLabel: isAr ? 'المالية والنظام' : 'Finance & System',
            items: [
              { id: 'pricing', label: isAr ? 'التسعير والتوزيع والمالية' : 'Pricing & Dispatch', icon: Sliders },
              { id: 'services', label: isAr ? 'الخدمات ومناطق المنزلة' : 'Services & Zones', icon: MapPin },
              { id: 'finance', label: isAr ? 'الدفتر المالي والمحافظ' : 'Ledger & Wallets', icon: Wallet },
              { id: 'cloud_db', label: isAr ? 'قاعدة البيانات السحابية' : 'Cloud Database', icon: Cloud },
              { id: 'governance', label: isAr ? 'الصلاحيات والشكاوى والتدقيق' : 'RBAC & Audit Logs', icon: ShieldCheck },
            ],
          },
        ]
      : portalMode === 'merchant' && merchantSession
      ? [
          {
            groupLabel:
              merchantActivityProfile
                ? `بوابة ${merchantActivityProfile.title_ar}`
                : isAr
                ? 'بوابة التاجر'
                : 'Merchant Portal',
            items: merchantPortalNavItems.map(({ id, label, icon }) => ({ id, label, icon })),
          },
        ]
      : [];

  const navItems = navGroups.flatMap((g) => g.items);

  const activeNav = navItems.find((n) => n.id === activeTab) ?? navItems[0];

  const portalLabel =
    portalMode === 'admin'
      ? 'Otlobha Super Admin'
      : portalMode === 'merchant'
      ? isAr
        ? 'لوحة التاجر والصيدلي'
        : 'Merchant Portal'
      : portalMode === 'customer'
      ? isAr
        ? 'تطبيق العميل'
        : 'Customer App'
      : isAr
      ? 'تطبيق الطيارين'
      : 'Captain App';

  if (publicStoreSlug) {
    return (
      <PublicStoreWebPage
        merchantId={publicStoreSlug}
        onOpenPlatform={() => {
          setPublicStoreSlug(null);
          setPortalMode('customer');
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/');
          }
        }}
      />
    );
  }

  // Dedicated Captain Web App (/captain)
  if (portalMode === 'captain') {
    return (
      <div className="min-h-screen bg-[#F5F6FA] text-slate-900">
        <OfflineIndicator lang={lang} />
        {toast && (
          <div className="fixed top-3 inset-x-4 z-50 max-w-md mx-auto px-4 py-2.5 bg-teal-50 border border-teal-200 text-teal-900 rounded-xl text-xs font-semibold shadow-md flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>{toast}</span>
          </div>
        )}
        <main className="max-w-2xl w-full mx-auto px-1 sm:px-3 pt-1 sm:pt-3">
          <CaptainMobilePreview
            lang={lang}
            captains={captains}
            orders={orders}
            zones={zones}
            onRefreshCore={async () => {
              const z = await api.getZones().catch(() => []);
              if (Array.isArray(z) && z.length > 0) setZones(z);
            }}
            onNotify={notify}
          />
        </main>
      </div>
    );
  }

  // Dedicated Merchant Control Panel (/merchant or ?portal=merchant)
  if (portalMode === 'merchant') {
    const handleMerchantSignOut = async () => {
      await api.logoutSession().catch(() => {});
      setMerchantSession(null);
      try {
        localStorage.removeItem(MERCHANT_SESSION_KEY);
      } catch {
        // ignore
      }
      notify(isAr ? 'تم تسجيل الخروج من لوحة التاجر' : 'Signed out from Merchant Portal');
    };

    const handleToggleMerchantOpen = async () => {
      if (!merchantSession) return;
      const nextOpen = !Boolean(merchantSession.is_open_now);
      try {
        await api.updateMerchant(merchantSession.id, { is_open_now: nextOpen });
        const updated = { ...merchantSession, is_open_now: nextOpen };
        setMerchantSession(updated);
        try {
          localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        notify(
          nextOpen
            ? isAr
              ? 'تم فتح المتجر — يستقبل الطلبات وإشعارات الواتساب الآن'
              : 'Store is now Open'
            : isAr
            ? 'تم إغلاق المتجر مؤقتًا — لن تصلك طلبات حتى تعيد فتحه'
            : 'Store is now Closed'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : isAr ? 'تعذر تحديث حالة المتجر' : 'Failed to update store status');
      }
    };

    const handleSaveMerchantProfile = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!merchantSession) return;
      try {
        setSavingMerchantProfile(true);
        await api.updateMerchant(merchantSession.id, merchantProfileForm);
        const updated = { ...merchantSession, ...merchantProfileForm };
        setMerchantSession(updated);
        try {
          localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        setMerchantProfileModalOpen(false);
        notify(isAr ? 'تم حفظ بيانات المتجر بنجاح' : 'Store profile saved');
      } catch (err) {
        notify(err instanceof Error ? err.message : isAr ? 'تعذر حفظ التعديلات' : 'Failed to save profile');
      } finally {
        setSavingMerchantProfile(false);
      }
    };

    if (!merchantSession) {
      return (
        <div className="min-h-screen bg-slate-50 text-slate-900" dir={isAr ? 'rtl' : 'ltr'}>
          <OfflineIndicator lang={lang} />
          {toast && (
            <div className="fixed top-3 inset-x-4 z-50 max-w-md mx-auto px-4 py-2.5 bg-teal-50 border border-teal-200 text-teal-900 rounded-xl text-xs font-semibold shadow-md flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{toast}</span>
            </div>
          )}
          <div className="max-w-5xl mx-auto px-4 py-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg"
                  alt="Otlobha Logo"
                  className="w-10 h-10 rounded-xl bg-white object-contain p-0.5 shadow-sm border border-slate-200"
                />
                <div>
                  <h1 className="text-base font-black text-slate-900">
                    {isAr ? 'لوحة تحكم التجار والصيدليات – اطلبها' : 'Otlobha Merchant Portal'}
                  </h1>
                  <p className="text-xs text-slate-500">
                    {isAr ? 'إدارة الطلبات والمنتجات والفواتير والروشتات' : 'Manage orders, catalog, and invoices'}
                  </p>
                </div>
              </div>
              <PWAInstallButton lang={lang} onNotify={notify} />
            </div>

            <MerchantAuthPortal
              lang={lang}
              merchants={merchants}
              zones={zones}
              onVerified={(user) => {
                setMerchantSession(user);
                try {
                  localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(user));
                } catch {
                  // ignore
                }
                setActiveTab('orders');
                void refreshCore(false, user);
              }}
              onRefreshCore={() => refreshCore(false, null)}
              onNotify={notify}
            />
          </div>
        </div>
      );
    }

    const activeMerchantTab = merchantPortalNavItems.some((item) => item.id === activeTab)
      ? activeTab
      : 'orders';
    const activeMerchantNav =
      merchantPortalNavItems.find((item) => item.id === activeMerchantTab) ?? merchantPortalNavItems[0];

    return (
      <div className="min-h-screen flex bg-slate-50 text-slate-900" dir={isAr ? 'rtl' : 'ltr'}>
        <OfflineIndicator lang={lang} />
        <aside className="hidden md:flex w-64 shrink-0 bg-slate-900 text-slate-100 flex-col border-e border-slate-800">
          <div className="px-4 py-3.5 border-b border-slate-800 flex items-center gap-2.5">
            <img
              src={merchantSession.image_url || '/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg'}
              alt={merchantSession.business_name_ar}
              className="w-10 h-10 rounded-xl bg-white object-cover p-0.5 shadow-sm shrink-0"
            />
            <div className="min-w-0 text-start">
              <div className="text-sm font-black text-white truncate">{merchantSession.business_name_ar}</div>
              <div className="text-[10px] font-bold text-[#F5A623]">
                {merchantActivityProfile?.title_ar || (isAr ? 'بوابة التاجر' : 'Merchant Portal')}
              </div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
            {merchantPortalNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeMerchantTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors text-start cursor-pointer ${
                    active ? 'bg-[#A92224] text-white shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F5A623]' : ''}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-slate-800 space-y-2">
            <button
              type="button"
              onClick={() => void handleToggleMerchantOpen()}
              className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition ${
                merchantSession.is_open_now
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30'
                  : 'bg-rose-600/20 text-rose-300 border border-rose-500/40 hover:bg-rose-600/30'
              }`}
            >
              {merchantSession.is_open_now
                ? isAr
                  ? '● المتجر مفتوح الآن (اضغط للإغلاق)'
                  : '● Open Now (Click to Close)'
                : isAr
                ? '● المتجر مغلق الآن (اضغط للفتح)'
                : '● Closed Now (Click to Open)'}
            </button>
          </div>
        </aside>

        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex md:hidden">
            <aside className="w-72 bg-slate-900 text-slate-100 flex flex-col h-full shadow-2xl relative">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="absolute top-4 end-4 p-2 text-slate-400 hover:text-white"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="px-4 py-3.5 border-b border-slate-800 flex items-center gap-2.5">
                <img
                  src={merchantSession.image_url || '/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg'}
                  alt={merchantSession.business_name_ar}
                  className="w-9 h-9 rounded-lg bg-white object-cover p-0.5"
                />
                <span className="text-sm font-bold text-white truncate pe-6">{merchantSession.business_name_ar}</span>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {merchantPortalNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeMerchantTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-start ${
                        active ? 'bg-[#A92224] text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </aside>
            <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        <div className="flex-1 min-w-0 flex flex-col">
          <header className="bg-white border-b border-slate-200 px-4 md:px-6 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden p-2 -ms-2 rounded-lg hover:bg-slate-100 text-slate-700"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="font-bold text-sm text-slate-800 truncate">{activeMerchantNav?.label || ''}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0 relative">
              <button
                type="button"
                onClick={() => void handleToggleMerchantOpen()}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                  merchantSession.is_open_now
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                }`}
              >
                {merchantSession.is_open_now ? (isAr ? 'مفتوح' : 'Open') : isAr ? 'مغلق' : 'Closed'}
              </button>

              <PWAInstallButton lang={lang} onNotify={notify} />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setHeaderMenuOpen((prev) => !prev)}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                  aria-label="Merchant settings"
                >
                  <Settings className="w-5 h-5" />
                </button>
                {headerMenuOpen && (
                  <div className="absolute end-0 mt-2 w-56 bg-white border border-slate-200 rounded-2xl shadow-xl py-2 z-50 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setMerchantProfileForm({
                          business_name_ar: merchantSession.business_name_ar || '',
                          business_name_en: merchantSession.business_name_en || '',
                          branch_name: (merchantSession as any).branch_name || '',
                          working_hours: merchantSession.working_hours || '',
                          description_ar: (merchantSession as any).description_ar || '',
                          image_url: merchantSession.image_url || '',
                          cover_image_url: (merchantSession as any).cover_image_url || '',
                        });
                        setMerchantProfileModalOpen(true);
                        setHeaderMenuOpen(false);
                      }}
                      className="w-full text-start px-4 py-2.5 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-2.5"
                    >
                      <Pencil className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>{isAr ? 'تعديل بيانات المتجر' : 'Edit Store Profile'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void refreshCore(false, merchantSession);
                        setHeaderMenuOpen(false);
                      }}
                      className="w-full text-start px-4 py-2.5 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-2.5"
                    >
                      <RefreshCw className="w-4 h-4 text-teal-600 shrink-0" />
                      <span>{isAr ? 'تحديث الطلبات والبيانات' : 'Refresh'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLang(isAr ? 'en' : 'ar');
                        setHeaderMenuOpen(false);
                      }}
                      className="w-full text-start px-4 py-2.5 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-2.5"
                    >
                      <Languages className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>{isAr ? 'English (الإنجليزية)' : 'العربية (Arabic)'}</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setMerchantDeleteModalOpen(true);
                        setHeaderMenuOpen(false);
                      }}
                      className="w-full text-start px-4 py-2.5 hover:bg-rose-50 text-rose-600 font-medium flex items-center gap-2.5"
                    >
                      <Trash2 className="w-4 h-4 shrink-0" />
                      <span>{isAr ? 'حذف حساب المتجر' : 'Delete Account'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void handleMerchantSignOut();
                        setHeaderMenuOpen(false);
                      }}
                      className="w-full text-start px-4 py-2.5 hover:bg-rose-50 text-rose-700 font-semibold flex items-center gap-2.5"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>{isAr ? 'تسجيل الخروج' : 'Sign Out'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {toast && (
            <div className="mx-6 mt-4 px-4 py-2.5 bg-teal-50 border border-teal-200 text-teal-900 rounded-lg text-xs font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto pb-24 md:pb-8">
            {activeMerchantTab === 'orders' && (
              <MerchantStoreOrdersView
                lang={lang}
                merchant={merchantSession}
                orders={orders}
                categories={categories}
                onRefresh={() => refreshCore(false, merchantSession)}
                onNotify={notify}
              />
            )}
            {activeMerchantTab === 'merchant_menu' && (
              <MerchantActivityWorkspace lang={lang} merchant={merchantSession} mode="menu" onNotify={notify} />
            )}
            {activeMerchantTab === 'merchant_regulatory' && (
              <MerchantActivityWorkspace lang={lang} merchant={merchantSession} mode="regulatory" onNotify={notify} />
            )}
            {activeMerchantTab === 'merchant_staff' && (
              <MerchantActivityWorkspace
                lang={lang}
                merchant={merchantSession}
                mode="staff"
                onMerchantUpdated={(updated) => {
                  setMerchantSession((prev) => {
                    const next = prev ? { ...prev, ...updated } : (updated as MerchantRecord);
                    try {
                      localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(next));
                    } catch {
                      // ignore
                    }
                    return next;
                  });
                }}
                onNotify={notify}
              />
            )}
            {activeMerchantTab === 'merchant_excel' && (
              <MerchantMasterLinkPanel
                merchantId={merchantSession.id}
                categories={categories}
                merchantProducts={[]}
                initialSubTab="excel"
                onRefresh={() => void refreshCore(false, merchantSession)}
                onToast={notify}
              />
            )}
            {activeMerchantTab === 'catalog' && (
              <CatalogSection
                lang={lang}
                merchants={merchants}
                portalMode="merchant"
                merchantSession={merchantSession}
                onRefreshCore={() => refreshCore(false, merchantSession)}
                onMerchantUpdated={(updated) => {
                  setMerchantSession((prev) => {
                    const next = prev ? { ...prev, ...updated } : updated;
                    try {
                      localStorage.setItem(MERCHANT_SESSION_KEY, JSON.stringify(next));
                    } catch {
                      // ignore
                    }
                    return next;
                  });
                }}
                onNotify={notify}
              />
            )}
          </main>

          {/* Mobile Bottom Navigation */}
          <nav className="md:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 px-2 py-1.5 flex items-center justify-around z-40">
            {merchantPortalNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeMerchantTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl text-[10px] font-bold ${
                    active ? 'text-[#A92224]' : 'text-slate-500'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.shortLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <AccountDeletionModal
          open={merchantDeleteModalOpen}
          onClose={() => setMerchantDeleteModalOpen(false)}
          accountType="merchant"
          isAr={isAr}
          onDeleted={(_ref, msg) => {
            setMerchantDeleteModalOpen(false);
            setMerchantSession(null);
            try {
              localStorage.removeItem(MERCHANT_SESSION_KEY);
            } catch {
              // ignore
            }
            notify(msg || (isAr ? 'تم حذف حساب المتجر بنجاح' : 'Merchant account deleted'));
          }}
        />

        {merchantProfileModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveMerchantProfile}
              className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <h3 className="text-sm font-bold text-slate-900">
                  {isAr ? 'تعديل بيانات المتجر' : 'Edit Store Profile'}
                </h3>
                <button
                  type="button"
                  onClick={() => setMerchantProfileModalOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'اسم المتجر بالعربية' : 'Store Name (AR)'}
                </label>
                <input
                  type="text"
                  value={merchantProfileForm.business_name_ar}
                  onChange={(e) => setMerchantProfileForm((f) => ({ ...f, business_name_ar: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'اسم الفرع' : 'Branch Name'}
                </label>
                <input
                  type="text"
                  value={merchantProfileForm.branch_name}
                  onChange={(e) => setMerchantProfileForm((f) => ({ ...f, branch_name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isAr ? 'مواعيد العمل' : 'Working Hours'}
                </label>
                <input
                  type="text"
                  value={merchantProfileForm.working_hours}
                  onChange={(e) => setMerchantProfileForm((f) => ({ ...f, working_hours: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMerchantProfileModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingMerchantProfile}
                  className="px-4 py-2 rounded-xl bg-[#A92224] text-white text-xs font-bold disabled:opacity-60"
                >
                  {savingMerchantProfile ? '...' : isAr ? 'حفظ التغييرات' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // Dedicated Customer Storefront Web App (no admin sidebar, no portal switcher, locked to storefront)
  if (portalMode !== 'admin') {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <OfflineIndicator lang={lang} />
        {toast && (
          <div className="fixed top-3 inset-x-4 z-50 max-w-md mx-auto px-4 py-2.5 bg-teal-50 border border-teal-200 text-teal-900 rounded-xl text-xs font-semibold shadow-md flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>{toast}</span>
          </div>
        )}
        <main className="max-w-5xl w-full mx-auto px-2 sm:px-4 pt-2 sm:pt-4">
          <CustomerMobilePreview lang={lang} onNotify={notify} onRefreshCore={() => Promise.resolve()} />
        </main>
        <React.Suspense fallback={null}>
          <DownloadBubble onNotify={notify} />
        </React.Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <OfflineIndicator lang={lang} />
      <>
          {/* Desktop Sidebar */}
          <aside className="hidden md:flex w-64 shrink-0 bg-slate-900 text-slate-100 flex-col border-e border-slate-800">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2.5 justify-center">
              <img
                src="/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg"
                alt="Otlobha Logo"
                className="w-10 h-10 rounded-xl bg-white object-contain p-0.5 shadow-sm"
              />
              <div className="text-start">
                <div className="text-sm font-black text-white leading-tight">اطلبها Otlobha</div>
                <div className="text-[10px] font-bold text-[#F5A623]">{portalLabel}</div>
              </div>
            </div>

            <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
              {navGroups.map((grp) => (
                <div key={grp.groupLabel} className="space-y-1">
                  <div className="px-3 text-[10px] font-black tracking-wider uppercase text-slate-400">
                    {grp.groupLabel}
                  </div>
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => setActiveTab(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium transition-colors text-start cursor-pointer ${
                          active
                            ? 'bg-[#A92224] text-white shadow-sm'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F5A623]' : ''}`} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}

              {portalMode === 'admin' && !adminUser && (
                <div className="p-3 bg-slate-800/70 rounded-lg text-xs text-slate-300 space-y-2">
                  <p className="font-bold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-orange-400 shrink-0" />
                    <span>{isAr ? 'تسجيل الدخول مطلوب' : 'Login Required'}</span>
                  </p>
                  <p className="leading-relaxed text-slate-400">
                    {isAr
                      ? 'المنظومة محمية بالكامل. يجب تسجيل الدخول أولاً لتفعيل لوحة التحكم والخدمات.'
                      : 'The system requires authentication before accessing control features.'}
                  </p>
                </div>
              )}
            </nav>
          </aside>

          {/* Mobile Drawer Overlay */}
          {mobileMenuOpen && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex md:hidden">
              <aside className="w-72 bg-slate-900 text-slate-100 flex flex-col h-full shadow-2xl relative">
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="absolute top-4 end-4 p-2 text-slate-400 hover:text-white"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-center">
                  <img
                    src="/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg"
                    alt="Otlobha Logo"
                    className="w-9 h-9 rounded-lg bg-white object-contain p-0.5 shadow-sm"
                  />
                </div>

                <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                  {navItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-start ${
                          active ? 'bg-orange-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </aside>
              <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
            </div>
          )}
      </>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 md:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm font-semibold text-slate-800">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 -ms-2 rounded-lg hover:bg-slate-100 text-slate-700"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-semibold text-slate-800 truncate">
              {activeNav?.label || ''}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0 relative">
            <PWAInstallButton lang={lang} onNotify={notify} />

            {portalMode === 'admin' && adminUser && (
              <button
                type="button"
                onClick={() => setActiveTab('cloud_db')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${
                  activeTab === 'cloud_db'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : firebaseUser
                    ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'قاعدة البيانات السحابية' : 'Cloud DB'}</span>
              </button>
            )}

            {portalMode === 'admin' && adminUser && (
              <div className="hidden md:flex items-center gap-2 px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-lg text-xs">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span className="font-semibold text-slate-800">{adminUser.full_name}</span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600">{adminUser.role_name_ar || adminUser.role}</span>
              </div>
            )}

            <div className="relative">
              <button
                onClick={() => setHeaderMenuOpen((prev) => !prev)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors flex items-center justify-center shadow-sm"
                aria-label="Settings and actions"
              >
                <Settings className="w-5 h-5" />
              </button>

              {headerMenuOpen && (
                <div className="absolute end-0 mt-2 w-56 bg-white border border-slate-200 rounded-2xl shadow-xl py-2 z-50 text-xs">
                  <button
                    onClick={() => {
                      setLang(isAr ? 'en' : 'ar');
                      setHeaderMenuOpen(false);
                    }}
                    className="w-full text-start px-4 py-2.5 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-2.5"
                  >
                    <Languages className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>{isAr ? 'English (الإنجليزية)' : 'العربية (Arabic)'}</span>
                  </button>
                  <button
                    onClick={() => {
                      void refreshCore();
                      setHeaderMenuOpen(false);
                    }}
                    className="w-full text-start px-4 py-2.5 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-2.5"
                  >
                    <RefreshCw className="w-4 h-4 text-teal-600 shrink-0" />
                    <span>{isAr ? 'تحديث البيانات' : 'Refresh Data'}</span>
                  </button>
                  {portalMode === 'admin' && adminUser && (
                    <>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        onClick={() => {
                          handleAdminLogout();
                          setHeaderMenuOpen(false);
                        }}
                        className="w-full text-start px-4 py-2.5 hover:bg-rose-50 text-rose-700 font-semibold flex items-center gap-2.5"
                      >
                        <LogOut className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>{isAr ? 'خروج الإدارة' : 'Admin Sign Out'}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {toast && (
          <div className="mx-6 mt-4 px-4 py-2.5 bg-teal-50 border border-teal-200 text-teal-900 rounded-lg text-xs font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {authChecking ? (
            <div className="py-16 text-center text-sm text-slate-500">
              {isAr ? 'جاري التحقق من جلسة الإدارة...' : 'Verifying administrator session...'}
            </div>
          ) : !adminUser ? (
            <AdminLoginPortal
              lang={lang}
              onSuccess={async (user) => {
                adminUserRef.current = user;
                setAdminUser(user);
                await refreshCore(true);
              }}
              onNotify={notify}
            />
          ) : (
            <>
              {portalMode === 'admin' && adminUser?.role === 'super_admin' && activeNav && (
                <AdminDataTools
                  section={activeTab}
                  label={activeNav.label}
                  onNotify={notify}
                  onRefresh={refreshCore}
                />
              )}
              {activeTab === 'overview' && (
                <OverviewSection
                  lang={lang}
                  adminEmail={adminUser?.email || ''}
                  overview={overview}
                  services={services}
                  captains={captains}
                  orders={orders}
                  onNavigate={setActiveTab}
                  onToggleService={handleQuickToggleService}
                  onRefresh={refreshCore}
                  onNotify={notify}
                />
              )}
              {activeTab === 'customers' && (
                <CustomersSection
                  lang={lang}
                  adminEmail={adminUser?.email || ''}
                  captains={captains}
                  zones={zones}
                  onRefreshCore={refreshCore}
                  onNotify={notify}
                />
              )}
              {activeTab === 'support' && (
                <SupportCenterSection lang={lang} onNotify={notify} onRefreshCore={refreshCore} />
              )}
              {activeTab === 'notifications' && (
                <NotificationsSection lang={lang} zones={zones} captains={captains} onNotify={notify} />
              )}
              {activeTab === 'services' && (
                <ServicesZonesSection lang={lang} services={services} zones={zones} onRefresh={refreshCore} onNotify={notify} />
              )}
              {activeTab === 'pricing' && portalMode === 'admin' && <PricingDispatchSection lang={lang} zones={zones} onNotify={notify} />}
              {activeTab === 'main_categories' && portalMode === 'admin' && (
                <AdminMainCategoriesSection
                  lang={lang}
                  merchants={merchants}
                  categories={categories}
                  onNotify={notify}
                />
              )}
              {activeTab === 'master_catalog' && portalMode === 'admin' && (
                <MasterCatalogAdminSection
                  categories={categories}
                  merchants={merchants}
                  onRefresh={() => void refreshCore()}
                  onToast={notify}
                />
              )}
              {activeTab === 'catalog' && (
                <CatalogSection
                  lang={lang}
                  merchants={merchants}
                  portalMode="admin"
                  merchantSession={null}
                  onOpenMasterCatalog={() => setActiveTab('master_catalog')}
                  onRefreshCore={refreshCore}
                  onMerchantUpdated={(updated) => {
                    setMerchants((prev) =>
                      prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m))
                    );
                  }}
                  onNotify={notify}
                />
              )}
              {activeTab === 'rapid_pricing' && portalMode === 'admin' && (
                <RapidPricingSection
                  lang={lang}
                  merchants={merchants}
                  categories={categories}
                  onNotify={notify}
                  onPricesChanged={() => void refreshCore()}
                />
              )}
              {activeTab === 'invoice_design' && <InvoiceDesignSection lang={lang} onNotify={notify} />}
              {activeTab === 'captains' && (
                <CaptainsKycSection lang={lang} captains={captains} onRefresh={refreshCore} onNotify={notify} />
              )}
              {activeTab === 'rides_management' && portalMode === 'admin' && (
                <RidesManagementSection lang={lang} captains={captains} onRefreshCore={refreshCore} notify={notify} />
              )}
              {activeTab === 'parcels_cargo' && portalMode === 'admin' && (
                <ParcelsCargoSection
                  lang={lang}
                  captains={captains}
                  adminEmail={adminUser?.email ?? ''}
                  notify={notify}
                />
              )}
              {activeTab === 'home_services' && portalMode === 'admin' && (
                <HomeServicesAdminSection lang={lang} notify={notify} />
              )}
              {activeTab === 'merchant_onboarding' && portalMode === 'admin' && (
                <AdminOnboardingReviewSection lang={lang} onRefreshCore={refreshCore} onNotify={notify} />
              )}
              {activeTab === 'store_reviews' && portalMode === 'admin' && (
                <StoreReviewsAdminSection lang={lang} onNotify={notify} />
              )}
              {activeTab === 'recipes' && portalMode === 'admin' && (
                <AdminRecipesSection lang={lang} onNotify={notify} />
              )}
              {activeTab === 'rewards' && portalMode === 'admin' && (
                <AdminRewardsSection
                  lang={lang}
                  merchants={merchants}
                  categories={categories}
                  onNotify={notify}
                />
              )}
              {activeTab === 'auto_chat' && portalMode === 'admin' && (
                <AdminAutoChatConfigSection isAr={isAr} onNotify={notify} />
              )}
              {activeTab === 'whatsapp_alerts' && portalMode === 'admin' && (
                <AdminWhatsappSection lang={lang} onNotify={notify} />
              )}
              {activeTab === 'nfc_cards' && portalMode === 'admin' && (
                <AdminNfcCardsSection lang={lang} onNotify={notify} />
              )}
              {activeTab === 'download_bubble' && portalMode === 'admin' && (
                <AdminDownloadBubbleSection lang={lang} onNotify={notify} />
              )}
              {activeTab === 'orders' && (
                <MerchantsOrdersSection
                  lang={lang}
                  portalMode="admin"
                  adminEmail={adminUser?.email || ''}
                  merchants={merchants}
                  orders={orders}
                  zones={zones}
                  captains={captains}
                  categories={categories}
                  onRefresh={refreshCore}
                  onNotify={notify}
                />
              )}
              {activeTab === 'market' && (
                <MarketFinanceSection lang={lang} mode="market" onNotify={notify} onRefreshOverview={refreshCore} />
              )}
              {activeTab === 'finance' && (
                <MarketFinanceSection lang={lang} mode="finance" isSuperAdmin={adminUser?.role === 'super_admin'} onNotify={notify} onRefreshOverview={refreshCore} />
              )}
              {activeTab === 'cloud_db' && (
                <CloudDatabaseSection
                  firebaseUser={firebaseUser}
                  authReady={firebaseAuthReady}
                  serverStatus={serverSyncStatus}
                  cloudMeta={cloudVaultMeta}
                  progress={cloudProgress}
                  autoSyncEnabled={autoCloudSync}
                  onToggleAutoSync={handleToggleAutoCloudSync}
                  onSignInGoogle={handleSignInCloudGoogle}
                  onSignOutGoogle={handleSignOutCloudGoogle}
                  onPushNow={() => handleCloudPushNow(false)}
                  onRestoreNow={() => handleCloudRestoreNow(false)}
                  onRefreshStatus={async () => {
                    await refreshCloudSyncStatus();
                    notify('تم تحديث حالة قاعدة البيانات السحابية');
                  }}
                />
              )}
              {activeTab === 'governance' && (
                <GovernanceAuditSection lang={lang} onNotify={notify} onRefreshOverview={refreshCore} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}


export default function App() {
  return (
    <React.Suspense
      fallback={
        <div dir="rtl" className="min-h-screen grid place-items-center bg-[#FFF7ED] text-[#A92224] font-black">
          جاري التحميل…
        </div>
      }
    >
      <AppInner />
    </React.Suspense>
  );
}
