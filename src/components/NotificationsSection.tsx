import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Send,
  Smartphone,
  Truck,
  Store,
  Users,
  ExternalLink,
  Compass,
  ShieldCheck,
  ClipboardList,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  UserCheck,
  History,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AdminTaskAssignee,
  AdminTaskEvent,
  AdminTaskPriority,
  AdminTaskRecord,
  AdminTaskStatus,
  AdminTaskType,
  CaptainRecord,
  Language,
  NotificationRecord,
  NotificationTargetApp,
  ServiceZone,
} from '../shared/types.ts';

interface Props {
  lang: Language;
  zones: ServiceZone[];
  captains: CaptainRecord[];
  onNotify: (msg: string) => void;
}

type RedirectKind =
  | 'home'
  | 'categories'
  | 'category'
  | 'merchant'
  | 'product'
  | 'offers'
  | 'stores'
  | 'pharmacy'
  | 'rides'
  | 'parcels'
  | 'market'
  | 'free_order'
  | 'cart'
  | 'orders'
  | 'profile'
  | 'wallet'
  | 'support'
  | 'verify_email'
  | 'kyc_upload'
  | 'notifications'
  | 'tasks'
  | 'alerts'
  | 'finance'
  | 'fleet'
  | 'url';

interface SimpleCategory {
  id: string;
  name_ar: string;
  name_en?: string;
  full_path_ar?: string;
}

interface SimpleMerchant {
  id: string;
  name_ar: string;
  zone_name?: string;
}

interface SimpleProduct {
  id: string;
  name_ar: string;
  merchant_name?: string;
  base_price?: number;
  sale_price?: number | null;
}

export const NotificationsSection: React.FC<Props> = ({ lang, zones, captains, onNotify }) => {
  const isAr = lang === 'ar';
  const [history, setHistory] = useState<NotificationRecord[]>([]);
  const [filterApp, setFilterApp] = useState<string>('all_filter');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState<boolean>(false);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  const [targetApp, setTargetApp] = useState<NotificationTargetApp>('customer');
  const [targetZone, setTargetZone] = useState<string>('all');
  const [recipientId, setRecipientId] = useState<string>('');
  const [customerSegment, setCustomerSegment] = useState<'all' | 'unverified_email'>('all');
  const [customers, setCustomers] = useState<
    Array<{ id: string; full_name: string; email?: string | null; is_email_verified?: boolean | number }>
  >([]);
  const [categories, setCategories] = useState<SimpleCategory[]>([]);
  const [merchants, setMerchants] = useState<SimpleMerchant[]>([]);
  const [products, setProducts] = useState<SimpleProduct[]>([]);
  const [productSearch, setProductSearch] = useState<string>('');

  const [category, setCategory] = useState<'promo' | 'operational' | 'compliance' | 'alert'>('promo');
  const [redirectKind, setRedirectKind] = useState<RedirectKind>('home');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>('');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [customUrl, setCustomUrl] = useState<string>('');

  const [activeTab, setActiveTab] = useState<'broadcasts' | 'tasks'>('broadcasts');
  const [titleAr, setTitleAr] = useState<string>('');
  const [bodyAr, setBodyAr] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [fcmStatus, setFcmStatus] = useState<{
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
  } | null>(null);

  // Admin staff list & Operational Tasks assignment state
  const [allAdminStaff, setAllAdminStaff] = useState<AdminTaskAssignee[]>([]);
  const [taskType, setTaskType] = useState<AdminTaskType>('orders');
  const [taskAssignees, setTaskAssignees] = useState<AdminTaskAssignee[]>([]);
  const [taskAssigneeId, setTaskAssigneeId] = useState<string>('');
  const [taskPriority, setTaskPriority] = useState<AdminTaskPriority>('important');
  const [taskDueMinutes, setTaskDueMinutes] = useState<number>(60);
  const [taskOrderId, setTaskOrderId] = useState<string>('');
  const [taskTitle, setTaskTitle] = useState<string>('');
  const [taskDesc, setTaskDesc] = useState<string>('');
  const [creatingTask, setCreatingTask] = useState<boolean>(false);

  const [tasksList, setTasksList] = useState<AdminTaskRecord[]>([]);
  const [tasksSummary, setTasksSummary] = useState({
    total: 0,
    new_count: 0,
    in_progress_count: 0,
    delayed_count: 0,
    completed_count: 0,
  });
  const [tasksStatusFilter, setTasksStatusFilter] = useState<string>('all');
  const [tasksLoading, setTasksLoading] = useState<boolean>(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedTaskEvents, setSelectedTaskEvents] = useState<AdminTaskEvent[]>([]);
  const [reassignTargetId, setReassignTargetId] = useState<string>('');
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const unverifiedCustomersCount = customers.filter((c) => !Boolean(c.is_email_verified)).length;

  const computedDeepLink = useMemo(() => {
    if (redirectKind === 'category') {
      return selectedCategoryId ? `category:${selectedCategoryId}` : 'categories';
    }
    if (redirectKind === 'merchant') {
      return selectedMerchantId ? `merchant:${selectedMerchantId}` : 'stores';
    }
    if (redirectKind === 'product') {
      return selectedProductId ? `product:${selectedProductId}` : 'home';
    }
    if (redirectKind === 'url') {
      const trimmed = customUrl.trim();
      return trimmed ? `url:${trimmed}` : 'home';
    }
    return redirectKind;
  }, [redirectKind, selectedCategoryId, selectedMerchantId, selectedProductId, customUrl]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 60);
    return products
      .filter(
        (p) =>
          (p.name_ar || '').toLowerCase().includes(q) ||
          (p.merchant_name || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [products, productSearch]);

  const loadHistory = async () => {
    const [rows, status, custRows] = await Promise.all([
      api.getNotifications(filterApp === 'all_filter' ? undefined : filterApp),
      api.getFcmStatus(true).catch(() => null),
      api.getAdminCustomers().catch(() => []),
    ]);
    setHistory(rows);
    if (status) setFcmStatus(status);
    if (Array.isArray(custRows)) setCustomers(custRows);
  };

  const handleDeleteNotification = async (id: string) => {
    setDeletingId(id);
    try {
      await api.deleteNotification(id);
      setHistory((prev) => prev.filter((item) => item.id !== id));
      onNotify(isAr ? 'تم حذف الإشعار بنجاح' : 'Notification deleted');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'تعذر حذف الإشعار' : 'Failed to delete notification');
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAllNotifications = async () => {
    setClearingAll(true);
    try {
      const targetApp = filterApp === 'all_filter' ? undefined : filterApp;
      const res = await api.clearNotifications({ targetApp, keep: 0 });
      setConfirmClearAll(false);
      await loadHistory();
      onNotify(
        isAr
          ? `تم مسح ${res.deleted} إشعار بنجاح`
          : `Cleared ${res.deleted} notifications`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'تعذر مسح الإشعارات' : 'Failed to clear notifications');
    } finally {
      setClearingAll(false);
    }
  };

  useEffect(() => {
    setConfirmClearAll(false);
    loadHistory();
  }, [filterApp]);

  const loadTasks = async (statusOverride?: string) => {
    setTasksLoading(true);
    try {
      const st = statusOverride ?? tasksStatusFilter;
      const res = await api.getAdminTasks(st === 'all' ? undefined : { status: st });
      setTasksList(Array.isArray(res.tasks) ? res.tasks : []);
      if (res.summary) setTasksSummary(res.summary);
    } catch {
      // Non-super-admin or offline fallback handled silently
    } finally {
      setTasksLoading(false);
    }
  };

  useEffect(() => {
    loadTasks();
  }, [tasksStatusFilter]);

  useEffect(() => {
    api
      .getAdminTaskAssignees(taskType)
      .then((res) => {
        const list = Array.isArray(res.assignees) ? res.assignees : [];
        setTaskAssignees(list);
        setTaskAssigneeId((prev) => (list.some((a) => a.id === prev) ? prev : list[0]?.id || ''));
      })
      .catch(() => setTaskAssignees([]));
  }, [taskType]);

  useEffect(() => {
    Promise.all([
      api.getCategories().catch(() => []),
      api.getMerchants().catch(() => []),
      api.getProductsPaginated({ page: 1, limit: 100 }).catch(() => ({ items: [] })),
      api.getAdminTaskAssignees('general').catch(() => ({ assignees: [] })),
    ]).then(([catRows, merRows, prodRes, staffRes]) => {
      if (Array.isArray(catRows)) setCategories(catRows);
      if (Array.isArray(merRows)) setMerchants(merRows);
      const prodList = Array.isArray((prodRes as any)?.items)
        ? (prodRes as any).items
        : Array.isArray((prodRes as any)?.products)
        ? (prodRes as any).products
        : [];
      setProducts(prodList);
      if (Array.isArray((staffRes as any)?.assignees)) {
        setAllAdminStaff((staffRes as any).assignees);
      }
    });
  }, []);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !taskDesc.trim() || !taskAssigneeId) {
      onNotify(isAr ? 'يرجى استكمال عنوان المهمة والتفاصيل وتحديد الموظف المسؤول' : 'Fill task title, details, and assignee');
      return;
    }
    setCreatingTask(true);
    try {
      const res = await api.createAdminTask({
        title_ar: taskTitle.trim(),
        description_ar: taskDesc.trim(),
        task_type: taskType,
        priority: taskPriority,
        assigned_to_id: taskAssigneeId,
        due_in_minutes: taskDueMinutes,
        related_order_id: taskOrderId.trim() || undefined,
      });
      setTaskTitle('');
      setTaskDesc('');
      setTaskOrderId('');
      await Promise.all([loadTasks(), loadHistory()]);
      const fcm = res.fcm_delivery;
      const pushMsg = fcm?.topic_sent
        ? isAr
          ? ' — وصل الإشعار فوراً لهاتف الموظف عبر FCM'
          : ' — Instant FCM push delivered'
        : fcm && fcm.sent_count > 0
        ? isAr
          ? ` — تم إرسال الإشعار لـ ${fcm.sent_count} جهاز`
          : ` — Delivered to ${fcm.sent_count} device(s)`
        : '';
      onNotify((isAr ? 'تم إسناد المهمة التشغيلية بنجاح' : 'Operational task assigned') + pushMsg);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setCreatingTask(false);
    }
  };

  const openTaskAudit = async (task: AdminTaskRecord) => {
    if (selectedTaskId === task.id) {
      setSelectedTaskId(null);
      setSelectedTaskEvents([]);
      return;
    }
    setSelectedTaskId(task.id);
    setReassignTargetId(task.assigned_to_id);
    try {
      const detail = await api.getAdminTaskDetail(task.id);
      setSelectedTaskEvents(Array.isArray(detail.events) ? detail.events : []);
    } catch {
      setSelectedTaskEvents([]);
    }
  };

  const handleUpdateTask = async (taskId: string, payload: Record<string, unknown>) => {
    setUpdatingTaskId(taskId);
    try {
      await api.updateAdminTask(taskId, payload);
      await loadTasks();
      if (selectedTaskId === taskId) {
        const detail = await api.getAdminTaskDetail(taskId).catch(() => null);
        if (detail?.events) setSelectedTaskEvents(detail.events);
      }
      onNotify(isAr ? 'تم تحديث المهمة وتسجيل الإجراء في السجل' : 'Task updated and logged');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const applyTemplate = (preset: 'cust_verify_email' | 'cust_promo' | 'cust_offers' | 'cust_rx' | 'cap_peak' | 'cap_kyc') => {
    if (preset === 'cust_verify_email') {
      setTargetApp('customer');
      setCategory('alert');
      setRedirectKind('verify_email');
      setRecipientId('');
      setCustomerSegment('unverified_email');
      setTitleAr('وثّق بريدك الإلكتروني الآن');
      setBodyAr('اضغط على الإشعار لفتح صفحة التوثيق وإدخال الرمز المرسل على بريدك الإلكتروني لتأمين حسابك في اطلبها.');
    } else if (preset === 'cust_promo') {
      setTargetApp('customer');
      setCategory('promo');
      setRedirectKind('stores');
      setRecipientId('');
      setCustomerSegment('all');
      setTitleAr('عرض نهاية الأسبوع في المنزلة: توصيل بـ 10 ج.م فقط');
      setBodyAr('اطلب من أي سوبرماركت أو مطعم في المنزلة الآن واستمتع بتوصيل مخفض لفترة محدودة.');
    } else if (preset === 'cust_offers') {
      setTargetApp('customer');
      setCategory('promo');
      setRedirectKind('offers');
      setRecipientId('');
      setCustomerSegment('all');
      setTitleAr('تخفيضات اليوم متاحة الآن في قسم العروض');
      setBodyAr('اضغط على الإشعار للانتقال مباشرة إلى أحدث العروض والكوبونات النشطة في اطلبها.');
    } else if (preset === 'cust_rx') {
      setTargetApp('customer');
      setCategory('operational');
      setRedirectKind('pharmacy');
      setRecipientId('');
      setCustomerSegment('all');
      setTitleAr('صيدليات المنزلة المناوبة متاحة الآن');
      setBodyAr('ارسل صورة الروشتة أو اكتب طلبك ليراجعه الصيدلي المرخص خلال دقائق.');
    } else if (preset === 'cap_peak') {
      setTargetApp('captain');
      setCategory('operational');
      setRedirectKind('orders');
      setRecipientId('');
      setCustomerSegment('all');
      setTitleAr('ذروة طلبات الآن في وسط المنزلة والبصراط');
      setBodyAr('فرصة مضاعفة لزيادة دخلك: حوّل حالتك إلى متاح لاستقبال طلبات المتاجر والطرود الفورية.');
    } else {
      setTargetApp('captain');
      setCategory('compliance');
      setRedirectKind('kyc_upload');
      setRecipientId('');
      setCustomerSegment('all');
      setTitleAr('تذكير مهم بتحديث مستندات المركبة وحد الكاش');
      setBodyAr('تأكد من سريان رخصة المركبة وعدم تجاوز حد الكاش (1000 ج.م) لضمان استمرار استقبال الطلبات.');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleAr.trim() || !bodyAr.trim()) return;
    if (redirectKind === 'category' && !selectedCategoryId) {
      onNotify(isAr ? 'اختر القسم المستهدف أولًا' : 'Please select a target category');
      return;
    }
    if (redirectKind === 'merchant' && !selectedMerchantId) {
      onNotify(isAr ? 'اختر المتجر المستهدف أولًا' : 'Please select a target store');
      return;
    }
    if (redirectKind === 'product' && !selectedProductId) {
      onNotify(isAr ? 'اختر المنتج المستهدف أولًا' : 'Please select a target product');
      return;
    }
    if (redirectKind === 'url') {
      const trimmed = customUrl.trim();
      if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
        onNotify(isAr ? 'أدخل رابطًا صحيحًا يبدأ بـ https://' : 'Enter a valid URL starting with https://');
        return;
      }
    }

    setSending(true);
    try {
      const res = await api.sendNotification({
        target_app: targetApp,
        target_zone: targetZone,
        recipient_id: recipientId || null,
        target_segment: targetApp === 'customer' && !recipientId ? customerSegment : 'all',
        category,
        title_ar: titleAr,
        body_ar: bodyAr,
        deep_link: computedDeepLink,
      });
      setTitleAr('');
      setBodyAr('');
      await loadHistory();
      const fcm = res.fcm_delivery;
      const fcmNoteAr = fcm
        ? fcm.topic_sent
          ? ` — تم البث عبر قناة FCM (${fcm.topic_name})`
          : fcm.sent_count > 0
          ? ` — إرسال FCM فعلي: ${fcm.sent_count} من ${fcm.targeted_devices} جهاز`
          : fcm.reason === 'messaging/mismatched-credential'
          ? ' — تم الحفظ في التطبيق (مطلوب ربط صلاحية FCM لمشروع Firebase لإشعارات الخلفية)'
          : ` — تم الحفظ في التطبيق (${fcm.targeted_devices} جهاز مسجل)`
        : '';
      const fcmNoteEn = fcm
        ? fcm.topic_sent
          ? ` — FCM topic broadcast (${fcm.topic_name})`
          : fcm.sent_count > 0
          ? ` — FCM delivered: ${fcm.sent_count}/${fcm.targeted_devices} devices`
          : ` — Saved to inbox (${fcm.targeted_devices} registered devices)`
        : '';
      onNotify(
        isAr
          ? `تم إرسال الإشعار بنجاح${fcmNoteAr}`
          : `Notification sent${fcmNoteEn}`
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const appLabel = (app: string) => {
    if (app === 'customer') return isAr ? 'التطبيق الرئيسي (العملاء)' : 'Customer App';
    if (app === 'captain') return isAr ? 'تطبيق الطيارين (الكباتن)' : 'Captain App';
    if (app === 'merchant') return isAr ? 'بوابة التجار والصيدليات' : 'Merchant Portal';
    if (app === 'admin') return isAr ? 'تطبيق الإدارة (الموظفون)' : 'Otlobha Admin App';
    return isAr ? 'جميع التطبيقات' : 'All Apps';
  };

  const taskTypeLabel = (type: string) => {
    const map: Record<string, string> = {
      orders: 'متابعة الطلبات',
      fleet: 'الكباتن والأسطول',
      merchants: 'المتاجر والتجهيز',
      support: 'الدعم الفني والتذاكر',
      complaints: 'الشكاوى والتصعيد',
      finance: 'المالية والمحافظ',
      settlements: 'التسويات والتحويلات',
      general: 'تكليف إداري عام',
    };
    return isAr ? map[type] || type : type;
  };

  const taskStatusBadge = (status: AdminTaskStatus) => {
    switch (status) {
      case 'new':
        return { label: isAr ? 'جديدة' : 'New', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
      case 'in_progress':
        return { label: isAr ? 'قيد التنفيذ' : 'In Progress', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
      case 'completed':
        return { label: isAr ? 'مكتملة' : 'Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
      case 'delayed':
        return { label: isAr ? 'متأخرة' : 'Delayed', cls: 'bg-red-50 text-red-700 border-red-200' };
    }
  };

  const describeDeepLink = (dl?: string | null) => {
    const raw = String(dl || 'notifications').trim();
    const low = raw.toLowerCase();
    if (low === 'home') return isAr ? 'الصفحة الرئيسية' : 'Home';
    if (low === 'categories') return isAr ? 'صفحة الأقسام' : 'Categories';
    if (low.startsWith('category:')) {
      const id = raw.slice(9);
      const found = categories.find((c) => c.id === id);
      return isAr ? `قسم: ${found?.name_ar || id}` : `Category: ${found?.name_en || found?.name_ar || id}`;
    }
    if (low.startsWith('merchant:')) {
      const id = raw.slice(9);
      const found = merchants.find((m) => m.id === id);
      return isAr ? `متجر: ${found?.name_ar || id}` : `Store: ${found?.name_ar || id}`;
    }
    if (low.startsWith('product:')) {
      const id = raw.slice(8);
      const found = products.find((p) => p.id === id);
      return isAr ? `منتج: ${found?.name_ar || id}` : `Product: ${found?.name_ar || id}`;
    }
    if (low.startsWith('url:')) {
      return isAr ? `رابط خارجي: ${raw.slice(4)}` : `External URL: ${raw.slice(4)}`;
    }
    const mapAr: Record<string, string> = {
      offers: 'العروض والكوبونات',
      promo: 'العروض والكوبونات',
      stores: 'المتاجر والمطاعم',
      pharmacy: 'الصيدلية والروشتات',
      rides: 'المشاوير والتوصيل',
      parcels: 'اطلبها أي حاجة (طرود)',
      market: 'سوق اطلبها (C2C)',
      free_order: 'طلب نصي حر',
      cart: 'السلة',
      orders: 'الطلبات النشطة',
      profile: 'الملف الشخصي وحسابي',
      wallet: 'المحفظة والتسوية',
      support: 'الدعم الفني',
      verify_email: 'توثيق البريد الإلكتروني',
      kyc_upload: 'مستندات الكابتن (KYC)',
      notifications: 'صندوق الإشعارات',
      tasks: 'المهام والتكليفات (تطبيق الإدارة)',
      alerts: 'مركز التنبيهات الذكية (تطبيق الإدارة)',
      finance: 'المالية والتسويات (تطبيق الإدارة)',
      fleet: 'الكباتن والأسطول (تطبيق الإدارة)',
    };
    if (low.startsWith('task:')) return isAr ? `تكليف إداري #${raw.slice(5)}` : `Task #${raw.slice(5)}`;
    if (low.startsWith('order:')) return isAr ? `طلب #${raw.slice(6)}` : `Order #${raw.slice(6)}`;
    return isAr ? mapAr[low] || raw : raw;
  };

  const fcmReady = Boolean(fcmStatus?.configured && fcmStatus?.auth_probe?.ok !== false);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('broadcasts')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
              activeTab === 'broadcasts'
                ? 'bg-orange-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Bell className="w-4 h-4" />
            <span>{isAr ? 'إرسال الإشعارات والحملات' : 'Push Broadcasts'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('tasks');
              loadTasks();
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
              activeTab === 'tasks'
                ? 'bg-violet-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>{isAr ? 'تكليفات ومهام فريق الإدارة' : 'Admin Staff Tasks'}</span>
            {tasksSummary.new_count + tasksSummary.delayed_count > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-red-500 text-white tabular-nums">
                {tasksSummary.new_count + tasksSummary.delayed_count}
              </span>
            )}
          </button>
        </div>
        <div className="text-xs text-slate-500 px-2">
          {isAr
            ? `أجهزة الإدارة المسجلة للـ Push: ${fcmStatus?.registered_devices.admin ?? 0}`
            : `Admin Push Devices: ${fcmStatus?.registered_devices.admin ?? 0}`}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
            <span>{isAr ? 'إجمالي الإشعارات المرسلة' : 'Total Broadcasts'}</span>
            <Bell className="w-4 h-4 text-orange-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{history.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
            <span>{isAr ? 'تكليفات إدارية نشطة' : 'Active Admin Tasks'}</span>
            <ClipboardList className="w-4 h-4 text-violet-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {tasksSummary.new_count + tasksSummary.in_progress_count + tasksSummary.delayed_count}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums">
            {isAr
              ? `جديدة ${tasksSummary.new_count} · تنفيذ ${tasksSummary.in_progress_count} · متأخرة ${tasksSummary.delayed_count}`
              : `New ${tasksSummary.new_count} · Active ${tasksSummary.in_progress_count} · Delayed ${tasksSummary.delayed_count}`}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
            <span>{isAr ? 'إشعارات فريق الإدارة' : 'Admin App Push'}</span>
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {history.filter((h) => h.target_app === 'admin' || h.target_app === 'all').length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
            <span>{isAr ? 'أجهزة Push المسجلة' : 'Registered Push Devices'}</span>
            <Users className={`w-4 h-4 ${fcmReady ? 'text-emerald-600' : 'text-amber-600'}`} />
          </div>
          <p className="text-sm font-bold text-slate-900 mt-1">
            {fcmReady
              ? isAr
                ? 'إشعارات الهاتف مفعّلة'
                : 'Push Active'
              : isAr
              ? 'بانتظار اعتماد FCM السحابي'
              : 'FCM Credentials Pending'}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {isAr
              ? `الإجمالي: ${fcmStatus?.registered_devices.total ?? 0} (عملاء ${fcmStatus?.registered_devices.customer ?? 0} · طيارون ${fcmStatus?.registered_devices.captain ?? 0} · إدارة ${fcmStatus?.registered_devices.admin ?? 0})`
              : `Devices: ${fcmStatus?.registered_devices.total ?? 0} (Cust ${fcmStatus?.registered_devices.customer ?? 0} · Cap ${fcmStatus?.registered_devices.captain ?? 0} · Admin ${fcmStatus?.registered_devices.admin ?? 0})`}
          </p>
          {!fcmReady && fcmStatus?.auth_probe?.message && (
            <p className="text-[11px] text-amber-700 mt-1 leading-snug">
              {fcmStatus.auth_probe.message}
            </p>
          )}
        </div>
      </div>

      {activeTab === 'tasks' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleCreateTask} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-violet-700" />
                <span>{isAr ? 'إسناد مهمة أو تكليف تشغيلي لموظف' : 'Assign Operational Task'}</span>
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {isAr ? 'نوع المهمة (يحدد الصلاحية المختصة)' : 'Task Type'}
                </label>
                <select
                  value={taskType}
                  onChange={(e) => setTaskType(e.target.value as AdminTaskType)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="orders">{isAr ? 'متابعة الطلبات (تشغيل)' : 'Orders (Operations)'}</option>
                  <option value="fleet">{isAr ? 'الكباتن والأسطول (تشغيل)' : 'Fleet (Operations)'}</option>
                  <option value="merchants">{isAr ? 'المتاجر والتجهيز (تشغيل)' : 'Merchants (Operations)'}</option>
                  <option value="support">{isAr ? 'الدعم الفني والتذاكر (دعم)' : 'Support Tickets'}</option>
                  <option value="complaints">{isAr ? 'الشكاوى والتصعيد (دعم)' : 'Complaints'}</option>
                  <option value="finance">{isAr ? 'المالية والمحافظ (مالية)' : 'Finance & Wallets'}</option>
                  <option value="settlements">{isAr ? 'التسويات والتحويلات (مالية)' : 'Settlements'}</option>
                  <option value="general">{isAr ? 'تكليف عام (كل الموظفين)' : 'General (All Staff)'}</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {isAr ? 'الأولوية' : 'Priority'}
                </label>
                <select
                  value={taskPriority}
                  onChange={(e) => setTaskPriority(e.target.value as AdminTaskPriority)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="urgent">{isAr ? 'عاجل وفوري' : 'Urgent'}</option>
                  <option value="important">{isAr ? 'مهم' : 'Important'}</option>
                  <option value="normal">{isAr ? 'عادي' : 'Normal'}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'الموظف المسؤول (مصفّى تلقائياً حسب الاختصاص والصلاحية)' : 'Eligible Assignee'}
              </label>
              <select
                value={taskAssigneeId}
                onChange={(e) => setTaskAssigneeId(e.target.value)}
                required
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
              >
                {taskAssignees.length === 0 ? (
                  <option value="">{isAr ? 'لا يوجد موظفون مفعّلون لهذا الاختصاص' : 'No eligible staff found'}</option>
                ) : (
                  taskAssignees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name} — {emp.role_name_ar} (أجهزة Push: {emp.push_devices_count} · مهام مفتوحة: {emp.open_tasks_count})
                    </option>
                  ))
                )}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {isAr
                  ? 'سيصل إشعار فوري إلى تطبيق Otlobha Admin على هاتف الموظف المختار حتى لو كان التطبيق مغلقاً.'
                  : 'An instant FCM push notification will reach the employee even when the app is closed.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {isAr ? 'الموعد المستهدف للإنجاز' : 'Due In'}
                </label>
                <select
                  value={taskDueMinutes}
                  onChange={(e) => setTaskDueMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value={15}>{isAr ? 'خلال 15 دقيقة' : '15 minutes'}</option>
                  <option value={30}>{isAr ? 'خلال 30 دقيقة' : '30 minutes'}</option>
                  <option value={60}>{isAr ? 'خلال ساعة' : '1 hour'}</option>
                  <option value={120}>{isAr ? 'خلال ساعتين' : '2 hours'}</option>
                  <option value={240}>{isAr ? 'خلال 4 ساعات' : '4 hours'}</option>
                  <option value={1440}>{isAr ? 'خلال 24 ساعة' : '24 hours'}</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {isAr ? 'رقم / معرف طلب مرتبط (اختياري)' : 'Related Order ID (Optional)'}
                </label>
                <input
                  type="text"
                  value={taskOrderId}
                  onChange={(e) => setTaskOrderId(e.target.value)}
                  placeholder="ord_..."
                  dir="ltr"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'عنوان المهمة' : 'Task Title'}
              </label>
              <input
                type="text"
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder={isAr ? 'مثال: متابعة تأخير طلب #7844 وإعادة إسناد كابتن' : 'Task title...'}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'تفاصيل وتعليمات التنفيذ' : 'Instructions'}
              </label>
              <textarea
                rows={3}
                required
                value={taskDesc}
                onChange={(e) => setTaskDesc(e.target.value)}
                placeholder={isAr ? 'اكتب المطلوب بدقة ليظهر في إشعار الموظف وشاشة المهام...' : 'Task details...'}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={creatingTask || !taskAssigneeId}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
            >
              <Send className="w-4 h-4" />
              <span>
                {creatingTask
                  ? isAr
                    ? 'جاري إسناد المهمة وإرسال الإشعار...'
                    : 'Assigning...'
                  : isAr
                  ? 'إسناد المهمة وإرسال إشعار فوري'
                  : 'Assign Task & Push Now'}
              </span>
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'متابعة حالة المهام والتكليفات' : 'Task Tracking & Audit Log'}
              </h3>
              <div className="flex items-center gap-2">
                <select
                  value={tasksStatusFilter}
                  onChange={(e) => setTasksStatusFilter(e.target.value)}
                  className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                  <option value="new">{isAr ? 'جديدة' : 'New'}</option>
                  <option value="in_progress">{isAr ? 'قيد التنفيذ' : 'In Progress'}</option>
                  <option value="delayed">{isAr ? 'متأخرة' : 'Delayed'}</option>
                  <option value="completed">{isAr ? 'مكتملة' : 'Completed'}</option>
                </select>
                <button
                  type="button"
                  onClick={() => loadTasks()}
                  className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50"
                  title={isAr ? 'تحديث' : 'Refresh'}
                >
                  <RefreshCw className={`w-4 h-4 ${tasksLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {tasksList.length === 0 ? (
              <p className="text-xs text-slate-500 py-10 text-center">
                {isAr ? 'لا توجد مهام تشغيلية مسجلة في هذا التصنيف حالياً.' : 'No operational tasks found.'}
              </p>
            ) : (
              <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
                {tasksList.map((task) => {
                  const badge = taskStatusBadge(task.status);
                  const isOpen = selectedTaskId === task.id;
                  return (
                    <div key={task.id} className="border border-slate-200 rounded-xl p-3.5 space-y-2 hover:border-violet-300 transition-colors">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`px-2 py-0.5 text-[11px] font-bold rounded-md border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-slate-100 text-slate-700">
                            {taskTypeLabel(task.task_type)}
                          </span>
                          {task.priority === 'urgent' && (
                            <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-red-600 text-white">
                              {isAr ? 'عاجل' : 'Urgent'}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono-num text-slate-500">{task.created_at}</span>
                      </div>

                      <p className="text-sm font-bold text-slate-900">{task.title_ar}</p>
                      <p className="text-xs text-slate-600 leading-relaxed">{task.description_ar}</p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 pt-1">
                        <span className="flex items-center gap-1">
                          <UserCheck className="w-3.5 h-3.5 text-violet-600" />
                          <span>{isAr ? 'المسؤول:' : 'Assignee:'}</span>
                          <strong className="text-slate-900">{task.assigned_to_name}</strong>
                        </span>
                        {task.due_at && (
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-amber-600" />
                            <span>{isAr ? 'الموعد:' : 'Due:'}</span>
                            <span className="font-mono-num">{task.due_at.replace('T', ' ').slice(0, 16)}</span>
                          </span>
                        )}
                        {task.completed_at && (
                          <span className="flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {isAr ? 'أُنجزت:' : 'Done:'} {task.completed_at.replace('T', ' ').slice(0, 16)}
                            </span>
                          </span>
                        )}
                      </div>

                      {task.staff_notes && (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700">
                          <span className="font-bold text-slate-900">{isAr ? 'ملاحظات الموظف: ' : 'Staff notes: '}</span>
                          {task.staff_notes}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {task.status !== 'completed' && (
                            <button
                              type="button"
                              disabled={updatingTaskId === task.id}
                              onClick={() => handleUpdateTask(task.id, { status: 'completed' })}
                              className="px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold"
                            >
                              {isAr ? 'إغلاق كمكتملة' : 'Mark Complete'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openTaskAudit(task)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                          >
                            <History className="w-3.5 h-3.5" />
                            <span>{isOpen ? (isAr ? 'إخفاء السجل' : 'Hide Log') : isAr ? 'السجل وإعادة الإسناد' : 'Log & Reassign'}</span>
                          </button>
                        </div>
                        {task.status === 'delayed' && (
                          <span className="flex items-center gap-1 text-[11px] text-red-600 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>{isAr ? 'تجاوزت الموعد المحدد' : 'Overdue'}</span>
                          </span>
                        )}
                      </div>

                      {isOpen && (
                        <div className="mt-2 pt-3 border-t border-slate-200 space-y-3 bg-slate-50/70 rounded-lg p-3">
                          {task.status !== 'completed' && allAdminStaff.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={reassignTargetId}
                                onChange={(e) => setReassignTargetId(e.target.value)}
                                className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                              >
                                {allAdminStaff.map((emp) => (
                                  <option key={emp.id} value={emp.id}>
                                    {emp.full_name} ({emp.role_name_ar})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={updatingTaskId === task.id || reassignTargetId === task.assigned_to_id}
                                onClick={() => handleUpdateTask(task.id, { assigned_to_id: reassignTargetId })}
                                className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-50"
                              >
                                {isAr ? 'إعادة إسناد' : 'Reassign'}
                              </button>
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <p className="text-[11px] font-bold text-slate-700">
                              {isAr ? 'سجل الإسناد والتعديلات:' : 'Audit History:'}
                            </p>
                            {selectedTaskEvents.length === 0 ? (
                              <p className="text-[11px] text-slate-500">{isAr ? 'جاري تحميل السجل...' : 'Loading...'}</p>
                            ) : (
                              selectedTaskEvents.map((ev) => (
                                <div key={ev.id} className="text-[11px] text-slate-600 flex items-start justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                                  <div>
                                    <strong className="text-slate-900">{ev.actor_name}</strong>
                                    {ev.note ? ` — ${ev.note}` : ''}
                                  </div>
                                  <span className="font-mono-num text-slate-400 shrink-0">{ev.created_at}</span>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSend} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {isAr ? 'إرسال إشعار جديد مع توجيه مخصص' : 'Send Push Notification'}
            </h3>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 block">
              {isAr ? 'اختر التطبيق المستهدف' : 'Target Application'}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'customer' as const, label: isAr ? 'التطبيق الرئيسي (العملاء)' : 'Customer App', icon: Smartphone },
                { id: 'captain' as const, label: isAr ? 'تطبيق الطيارين (الكباتن)' : 'Captain App', icon: Truck },
                { id: 'merchant' as const, label: isAr ? 'بوابة التجار' : 'Merchant Portal', icon: Store },
                { id: 'admin' as const, label: isAr ? 'تطبيق الإدارة (الموظفون)' : 'Otlobha Admin App', icon: ShieldCheck },
                { id: 'all' as const, label: isAr ? 'جميع التطبيقات' : 'All Apps', icon: Users },
              ].map((item) => {
                const Icon = item.icon;
                const selected = targetApp === item.id;
                return (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => {
                      setTargetApp(item.id);
                      setRecipientId('');
                      if (item.id !== 'customer') setCustomerSegment('all');
                    }}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-orange-600 text-white border-orange-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'النطاق الجغرافي (المنزلة)' : 'Target Zone'}
              </label>
              <select
                value={targetZone}
                onChange={(e) => setTargetZone(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
              >
                <option value="all">{isAr ? 'كل مدينة ومركز المنزلة' : 'All El Manzala Zones'}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.name_ar}>
                    {isAr ? z.name_ar : z.name_en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'نوع الإشعار' : 'Category'}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as typeof category)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
              >
                <option value="promo">{isAr ? 'عرض / خصم / ذروة' : 'Promo / Peak'}</option>
                <option value="operational">{isAr ? 'تشغيلي / تحديث خدمة' : 'Operational'}</option>
                <option value="compliance">{isAr ? 'تنبيه مستندات / حد كاش' : 'Compliance / KYC'}</option>
                <option value="alert">{isAr ? 'تنبيه عاجل / صيانة' : 'Urgent Alert'}</option>
              </select>
            </div>
          </div>

          {targetApp === 'customer' && (
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'استهداف العملاء' : 'Customer Targeting'}
              </label>
              <select
                value={recipientId ? `cust:${recipientId}` : customerSegment}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'all' || val === 'unverified_email') {
                    setRecipientId('');
                    setCustomerSegment(val);
                  } else if (val.startsWith('cust:')) {
                    setCustomerSegment('all');
                    setRecipientId(val.slice(5));
                  }
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
              >
                <option value="all">{isAr ? 'جميع العملاء في النطاق المختار' : 'All Customers in Zone'}</option>
                <option value="unverified_email">
                  {isAr
                    ? `العملاء غير الموثّق بريدهم فقط (${unverifiedCustomersCount})`
                    : `Unverified Email Customers Only (${unverifiedCustomersCount})`}
                </option>
                {customers.map((c) => (
                  <option key={c.id} value={`cust:${c.id}`}>
                    {c.full_name}
                    {c.email ? ` — ${c.email}` : ''} ({c.is_email_verified ? (isAr ? 'موثّق' : 'Verified') : isAr ? 'غير موثّق' : 'Unverified'})
                  </option>
                ))}
              </select>
            </div>
          )}

          {targetApp === 'captain' && (
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'استهداف طيار محدد (اختياري)' : 'Specific Captain (Optional)'}
              </label>
              <select
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
              >
                <option value="">{isAr ? 'جميع الكباتن في النطاق المختار' : 'All Captains in Zone'}</option>
                {captains.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} — {c.zone_name} ({c.verification_status})
                  </option>
                ))}
              </select>
            </div>
          )}

          {targetApp === 'admin' && (
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {isAr ? 'استهداف موظف إداري محدد (أو كل الفريق)' : 'Specific Admin Staff (Optional)'}
              </label>
              <select
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
              >
                <option value="">{isAr ? 'جميع موظفي تطبيق الإدارة (Otlobha Admin)' : 'All Admin Staff'}</option>
                {allAdminStaff.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name} — {emp.role_name_ar} (أجهزة Push: {emp.push_devices_count})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Custom Notification Redirect / Deep-Link Target */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Compass className="w-4 h-4 text-orange-600" />
              <span>{isAr ? 'توجيه الإشعار عند الضغط عليه (الصفحة المستهدفة)' : 'Redirect Destination on Tap'}</span>
            </div>

            <select
              value={redirectKind}
              onChange={(e) => {
                const next = e.target.value as RedirectKind;
                setRedirectKind(next);
                if (next === 'verify_email' && targetApp !== 'customer') {
                  setTargetApp('customer');
                  setRecipientId('');
                }
              }}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
            >
              <optgroup label={isAr ? 'صفحات التطبيق الرئيسية' : 'Main Pages'}>
                <option value="home">{isAr ? 'الصفحة الرئيسية' : 'Home Page'}</option>
                <option value="categories">{isAr ? 'صفحة الأقسام الرئيسية والفرعية' : 'Categories Page'}</option>
                <option value="offers">{isAr ? 'صفحة العروض والكوبونات' : 'Offers & Coupons'}</option>
                <option value="stores">{isAr ? 'المتاجر والمطاعم' : 'Stores & Restaurants'}</option>
                <option value="cart">{isAr ? 'سلة المشتريات' : 'Shopping Cart'}</option>
                <option value="orders">{isAr ? 'الطلبات النشطة / طلباتي' : 'Orders'}</option>
                <option value="profile">{isAr ? 'حسابي والملف الشخصي' : 'Profile / Account'}</option>
                <option value="wallet">{isAr ? 'المحفظة والتسوية' : 'Wallet / Settlement'}</option>
                <option value="support">{isAr ? 'الدعم الفني والتواصل' : 'Customer Support'}</option>
                <option value="notifications">{isAr ? 'صندوق الإشعارات فقط' : 'Notifications Inbox'}</option>
              </optgroup>
              <optgroup label={isAr ? 'توجيه إلى عنصر محدد' : 'Specific Target'}>
                <option value="category">{isAr ? 'قسم محدد (اختر القسم)' : 'Specific Category'}</option>
                <option value="merchant">{isAr ? 'متجر محدد (اختر المتجر)' : 'Specific Store'}</option>
                <option value="product">{isAr ? 'منتج محدد (اختر المنتج)' : 'Specific Product'}</option>
                <option value="url">{isAr ? 'رابط خارجي مخصص (URL)' : 'Custom External URL'}</option>
              </optgroup>
              <optgroup label={isAr ? 'خدمات اطلبها والحساب' : 'Services & Account'}>
                <option value="pharmacy">{isAr ? 'خدمة الصيدلية والروشتات' : 'Pharmacy & Prescriptions'}</option>
                <option value="rides">{isAr ? 'خدمة المشاوير والتوصيل' : 'Rides Service'}</option>
                <option value="parcels">{isAr ? 'خدمة الطرود (اطلبها أي حاجة)' : 'Parcels Service'}</option>
                <option value="market">{isAr ? 'سوق اطلبها (C2C)' : 'Otlobha Market'}</option>
                <option value="free_order">{isAr ? 'طلب نصي حر' : 'Free-Text Order'}</option>
                <option value="verify_email">{isAr ? 'توثيق البريد الإلكتروني' : 'Verify Email'}</option>
                <option value="kyc_upload">{isAr ? 'مستندات الكابتن (KYC)' : 'Captain KYC'}</option>
              </optgroup>
              <optgroup label={isAr ? 'شاشات تطبيق الإدارة (Otlobha Admin)' : 'Admin App Screens'}>
                <option value="tasks">{isAr ? 'شاشة المهام والتكليفات' : 'Admin Tasks Screen'}</option>
                <option value="alerts">{isAr ? 'مركز التنبيهات الذكية' : 'Smart Alerts Center'}</option>
                <option value="fleet">{isAr ? 'الكباتن والأسطول' : 'Fleet & Captains'}</option>
                <option value="finance">{isAr ? 'المالية والتسويات' : 'Finance Hub'}</option>
              </optgroup>
            </select>

            {redirectKind === 'category' && (
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {isAr ? 'اختر القسم الذي سيُفتح مباشرة' : 'Select Target Category'}
                </label>
                <select
                  value={selectedCategoryId}
                  onChange={(e) => setSelectedCategoryId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="">{isAr ? '-- اختر القسم --' : '-- Choose Category --'}</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.full_path_ar || cat.name_ar}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {redirectKind === 'merchant' && (
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {isAr ? 'اختر المتجر الذي سيُفتح مباشرة' : 'Select Target Store'}
                </label>
                <select
                  value={selectedMerchantId}
                  onChange={(e) => setSelectedMerchantId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="">{isAr ? '-- اختر المتجر --' : '-- Choose Store --'}</option>
                  {merchants.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name_ar} {m.zone_name ? `— ${m.zone_name}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {redirectKind === 'product' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-600 block">
                  {isAr ? 'ابحث واختر المنتج الذي سيُفتح مباشرة' : 'Search & Select Target Product'}
                </label>
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder={isAr ? 'اكتب اسم المنتج أو المتجر للتصفية...' : 'Filter products...'}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                />
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                >
                  <option value="">{isAr ? '-- اختر المنتج --' : '-- Choose Product --'}</option>
                  {filteredProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name_ar} {p.merchant_name ? `(${p.merchant_name})` : ''}
                      {p.sale_price ?? p.base_price ? ` — ${p.sale_price ?? p.base_price} ج.م` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {redirectKind === 'url' && (
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {isAr ? 'الرابط الخارجي (يفتح عند الضغط على الإشعار)' : 'External URL'}
                </label>
                <div className="flex items-center gap-1.5">
                  <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="url"
                    dir="ltr"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                    placeholder="https://example.com/offer"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                  />
                </div>
              </div>
            )}

            <p className="text-[11px] text-slate-600">
              {isAr ? 'عند الضغط على الإشعار سيتم التحويل إلى: ' : 'Tapping redirects to: '}
              <strong className="text-orange-700">{describeDeepLink(computedDeepLink)}</strong>
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {isAr ? 'عنوان الإشعار' : 'Notification Title'}
            </label>
            <input
              type="text"
              required
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              placeholder={isAr ? 'مثال: خصم 20 ج.م على طلبات اليوم في المنزلة' : 'Notification title...'}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {isAr ? 'نص الرسالة' : 'Message Body'}
            </label>
            <textarea
              rows={3}
              required
              value={bodyAr}
              onChange={(e) => setBodyAr(e.target.value)}
              placeholder={isAr ? 'اكتب تفاصيل الإشعار التي ستظهر في الهاتف...' : 'Message body...'}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <p className="text-xs text-slate-500">{isAr ? 'قوالب جاهزة سريعة:' : 'Quick Templates:'}</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyTemplate('cust_offers')}
                className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded text-xs font-semibold whitespace-nowrap"
              >
                {isAr ? 'توجيه للعروض' : 'Offers Promo'}
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('cust_verify_email')}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs whitespace-nowrap"
              >
                {isAr ? 'توثيق البريد' : 'Verify Email'}
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('cust_promo')}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs whitespace-nowrap"
              >
                {isAr ? 'عرض متاجر' : 'Stores Promo'}
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('cust_rx')}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs whitespace-nowrap"
              >
                {isAr ? 'تنبيه صيدليات' : 'Pharmacy Alert'}
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('cap_peak')}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs whitespace-nowrap"
              >
                {isAr ? 'ذروة للطيارين' : 'Captain Peak'}
              </button>
              <button
                type="button"
                onClick={() => applyTemplate('cap_kyc')}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs whitespace-nowrap"
              >
                {isAr ? 'مستندات وكاش' : 'Captain KYC'}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={sending}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            <span>{sending ? (isAr ? 'جاري الإرسال...' : 'Sending...') : isAr ? 'إرسال الإشعار الآن' : 'Send Push Broadcast'}</span>
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {isAr ? 'سجل الإشعارات والحملات المرسلة' : 'Broadcast History'}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isAr
                  ? 'الحذف التلقائي مفعّل: يحتفظ النظام بآخر 20 إشعاراً فقط على مستوى المنظومة ويمسح الأقدم تلقائياً'
                  : 'Auto-cleanup active: keeps only the latest 20 notifications platform-wide'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterApp}
                onChange={(e) => setFilterApp(e.target.value)}
                className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
              >
                <option value="all_filter">{isAr ? 'كل التطبيقات' : 'All Apps'}</option>
                <option value="customer">{isAr ? 'تطبيق العملاء فقط' : 'Customer App'}</option>
                <option value="captain">{isAr ? 'تطبيق الطيارين فقط' : 'Captain App'}</option>
                <option value="merchant">{isAr ? 'بوابة التجار' : 'Merchant Portal'}</option>
                <option value="admin">{isAr ? 'تطبيق الإدارة (الموظفون)' : 'Otlobha Admin App'}</option>
                <option value="all">{isAr ? 'إشعارات عامة للجميع' : 'Broadcast to All'}</option>
              </select>
              {history.length > 0 && !confirmClearAll && (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  disabled={clearingAll}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isAr ? 'مسح الكل' : 'Clear All'}</span>
                </button>
              )}
              {confirmClearAll && (
                <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                  <span className="text-[11px] font-bold text-red-800">
                    {isAr ? 'تأكيد مسح الإشعارات؟' : 'Delete all?'}
                  </span>
                  <button
                    type="button"
                    onClick={handleClearAllNotifications}
                    disabled={clearingAll}
                    className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold disabled:opacity-50"
                  >
                    {clearingAll ? (isAr ? 'جاري المسح...' : 'Clearing...') : isAr ? 'نعم، امسح' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    disabled={clearingAll}
                    className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px] font-semibold"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {history.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              {isAr ? 'لا توجد إشعارات مرسلة في هذا النطاق بعد.' : 'No notifications sent yet.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {history.map((item) => (
                <div key={item.id} className="py-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900">{appLabel(item.target_app)}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">{item.target_zone === 'all' ? (isAr ? 'كل المنزلة' : 'All Zones') : item.target_zone}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono-num text-slate-500">{item.fcm_topic}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono-num text-slate-500">{item.created_at}</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteNotification(item.id)}
                        disabled={deletingId === item.id || clearingAll}
                        title={isAr ? 'حذف هذا الإشعار' : 'Delete notification'}
                        className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-sm font-bold text-slate-900">{item.title_ar}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.body_ar}</p>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 pt-1">
                    <span className="tabular-nums">
                      {isAr ? 'المستهدفون:' : 'Reach:'} <strong className="text-slate-800">{item.audience_count}</strong>
                    </span>
                    <span>
                      {isAr ? 'التوجيه:' : 'Target:'}{' '}
                      <strong className="text-orange-700">{describeDeepLink(item.deep_link)}</strong>
                    </span>
                    <span>
                      {isAr ? 'الحالة:' : 'Status:'}{' '}
                      <strong className={item.is_read ? 'text-teal-700' : 'text-orange-700'}>
                        {item.is_read ? (isAr ? 'تمت المشاهدة' : 'Seen') : isAr ? 'غير مقروء' : 'Unread'}
                      </strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};
