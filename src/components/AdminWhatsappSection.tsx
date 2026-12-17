import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Link2,
  Link2Off,
  Loader2,
  MessageCircle,
  Phone,
  QrCode,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { Language } from '../shared/types.ts';

interface Props {
  lang: Language;
  onNotify: (msg: string) => void;
}

type TransportMode = 'baileys_qr' | 'meta_cloud_api' | 'webhook_gateway';
type TemplateKey = 'merchant_template_ar' | 'captain_template_ar' | 'service_provider_template_ar';

const TEMPLATE_PLACEHOLDERS: Record<TemplateKey, string[]> = {
  merchant_template_ar: [
    '{order_number}',
    '{provider_name}',
    '{customer_name}',
    '{zone_name}',
    '{total}',
    '{payment_method}',
    '{details}',
  ],
  captain_template_ar: [
    '{order_number}',
    '{provider_name}',
    '{service_name}',
    '{pickup_address}',
    '{dropoff_address}',
    '{total}',
    '{details}',
  ],
  service_provider_template_ar: [
    '{order_number}',
    '{provider_name}',
    '{service_name}',
    '{customer_name}',
    '{address}',
    '{preferred_time}',
    '{details}',
  ],
};

export function AdminWhatsappSection({ lang, onNotify }: Props) {
  const isAr = lang === 'ar';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);

  const [isEnabled, setIsEnabled] = useState(false);
  const [transportMode, setTransportMode] = useState<TransportMode>('baileys_qr');
  const [senderPhone, setSenderPhone] = useState('');
  const [defaultCountryCode, setDefaultCountryCode] = useState('20');
  const [respectAvailability, setRespectAvailability] = useState(true);
  const [notifyMerchants, setNotifyMerchants] = useState(true);
  const [notifyCaptains, setNotifyCaptains] = useState(true);
  const [notifyServiceProviders, setNotifyServiceProviders] = useState(true);
  const [broadcastUnassignedCaptains, setBroadcastUnassignedCaptains] = useState(true);
  const [maxBroadcastRecipients, setMaxBroadcastRecipients] = useState(8);

  const [metaPhoneNumberId, setMetaPhoneNumberId] = useState('');
  const [metaAccessToken, setMetaAccessToken] = useState('');
  const [metaTemplateName, setMetaTemplateName] = useState('');
  const [metaLanguage, setMetaLanguage] = useState('ar');
  const [gatewayUrl, setGatewayUrl] = useState('');
  const [gatewayToken, setGatewayToken] = useState('');

  const [activeTemplateTab, setActiveTemplateTab] = useState<TemplateKey>('merchant_template_ar');
  const [merchantTemplate, setMerchantTemplate] = useState('');
  const [captainTemplate, setCaptainTemplate] = useState('');
  const [serviceProviderTemplate, setServiceProviderTemplate] = useState('');

  const [connection, setConnection] = useState<{
    status: string;
    has_saved_session: boolean;
    connected_phone: string | null;
    connected_jid: string | null;
    qr_data_url: string | null;
    pairing_code: string | null;
    error: string | null;
  }>({
    status: 'disconnected',
    has_saved_session: false,
    connected_phone: null,
    connected_jid: null,
    qr_data_url: null,
    pairing_code: null,
    error: null,
  });

  const [stats, setStats] = useState({ total: 0, sent_count: 0, failed_count: 0, skipped_count: 0 });
  const [logs, setLogs] = useState<any[]>([]);

  const [testPhone, setTestPhone] = useState('');
  const [testMessage, setTestMessage] = useState(
    '✅ رسالة تجريبية من منصة *اطلبها* — إشعارات الطلبات الفورية عبر الواتساب تعمل بنجاح!'
  );

  const applyServerSnapshot = useCallback(
    (data: Awaited<ReturnType<typeof api.getAdminWhatsappStatus>>, syncFormFields: boolean) => {
      if (syncFormFields && data.settings) {
        setIsEnabled(Boolean(data.settings.is_enabled));
        setTransportMode(data.settings.transport_mode || 'baileys_qr');
        setSenderPhone(data.settings.sender_phone || '');
        setDefaultCountryCode(data.settings.default_country_code || '20');
        setRespectAvailability(Boolean(data.settings.respect_provider_availability));
        setNotifyMerchants(Boolean(data.settings.notify_merchants));
        setNotifyCaptains(Boolean(data.settings.notify_captains));
        setNotifyServiceProviders(Boolean(data.settings.notify_service_providers));
        setBroadcastUnassignedCaptains(Boolean(data.settings.broadcast_unassigned_captains));
        setMaxBroadcastRecipients(Number(data.settings.max_broadcast_recipients || 8));
        setMetaPhoneNumberId(data.settings.meta_phone_number_id || '');
        setMetaAccessToken(data.settings.meta_access_token_masked || data.settings.meta_access_token || '');
        setMetaTemplateName(data.settings.meta_template_name || '');
        setMetaLanguage(data.settings.meta_language || 'ar');
        setGatewayUrl(data.settings.gateway_url || '');
        setGatewayToken(data.settings.gateway_token_masked || data.settings.gateway_token || '');
        setMerchantTemplate(data.settings.merchant_template_ar || '');
        setCaptainTemplate(data.settings.captain_template_ar || '');
        setServiceProviderTemplate(data.settings.service_provider_template_ar || '');
      }
      if (data.connection) setConnection(data.connection);
      if (data.stats) setStats(data.stats);
      if (Array.isArray(data.logs)) setLogs(data.logs);
      if (!syncFormFields && data.connection?.status === 'connected' && data.settings?.is_enabled) {
        setIsEnabled(true);
      }
      if (!syncFormFields && data.connection?.connected_phone) {
        setSenderPhone((prev) => prev || data.connection.connected_phone || '');
      }
    },
    []
  );

  const loadStatus = useCallback(
    async (syncForm = true) => {
      try {
        if (syncForm) setLoading(true);
        const res = await api.getAdminWhatsappStatus(80);
        applyServerSnapshot(res, syncForm);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : isAr ? 'تعذر تحميل إعدادات الواتساب' : 'Failed to load WhatsApp settings');
      } finally {
        if (syncForm) setLoading(false);
      }
    },
    [applyServerSnapshot, isAr, onNotify]
  );

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  // Poll connection state & QR updates while waiting for scan or pairing code confirmation
  useEffect(() => {
    const activeStates = new Set(['connecting', 'qr_ready', 'pairing_code_ready']);
    if (!activeStates.has(connection.status)) return;
    const timer = window.setInterval(() => {
      void api
        .getAdminWhatsappStatus(40)
        .then((res) => {
          applyServerSnapshot(res, false);
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [connection.status, applyServerSnapshot]);

  const handleSaveSettings = async (overrideEnabled?: boolean) => {
    try {
      setSaving(true);
      const nextEnabled = overrideEnabled !== undefined ? overrideEnabled : isEnabled;
      const res = await api.updateAdminWhatsappSettings({
        is_enabled: nextEnabled,
        transport_mode: transportMode,
        sender_phone: senderPhone.trim(),
        default_country_code: defaultCountryCode.trim() || '20',
        respect_provider_availability: respectAvailability,
        notify_merchants: notifyMerchants,
        notify_captains: notifyCaptains,
        notify_service_providers: notifyServiceProviders,
        broadcast_unassigned_captains: broadcastUnassignedCaptains,
        max_broadcast_recipients: maxBroadcastRecipients,
        meta_phone_number_id: metaPhoneNumberId.trim(),
        meta_access_token: metaAccessToken.trim(),
        meta_template_name: metaTemplateName.trim(),
        meta_language: metaLanguage.trim() || 'ar',
        gateway_url: gatewayUrl.trim(),
        gateway_token: gatewayToken.trim(),
        merchant_template_ar: merchantTemplate,
        captain_template_ar: captainTemplate,
        service_provider_template_ar: serviceProviderTemplate,
      });
      if (res.settings) {
        setIsEnabled(Boolean(res.settings.is_enabled));
      }
      onNotify(isAr ? 'تم حفظ إعدادات وسياسة رسائل الواتساب بنجاح' : 'WhatsApp settings saved successfully');
      await loadStatus(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'تعذر حفظ الإعدادات' : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleConnect = async (mode: 'qr' | 'pairing_code') => {
    if (mode === 'pairing_code' && !senderPhone.trim()) {
      onNotify(isAr ? 'يرجى كتابة رقم الهاتف المرسل أولاً قبل طلب كود الربط' : 'Enter sender phone first');
      return;
    }
    try {
      setConnecting(true);
      const res = await api.connectAdminWhatsapp({
        mode,
        phone: senderPhone.trim() || undefined,
        force_fresh: mode === 'pairing_code' || connection.status === 'error' || connection.status === 'logged_out',
      });
      if (res.connection) {
        setConnection((prev) => ({
          ...prev,
          status: res.connection.status,
          qr_data_url: res.connection.qr_data_url,
          pairing_code: res.connection.pairing_code,
          connected_phone: res.connection.connected_phone,
          error: res.connection.error,
        }));
      }
      if (mode === 'pairing_code') {
        onNotify(
          isAr
            ? 'تم إصدار كود الربط — افتح واتساب على هاتف المرسل > الأجهزة المرتبطة > ربط برقم الهاتف وأدخل الكود'
            : 'Pairing code generated'
        );
      } else {
        onNotify(isAr ? 'تم تجهيز رمز الـ QR — امسحه من واتساب على الهاتف المرسل' : 'QR code ready to scan');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'تعذر بدء الربط' : 'Failed to start connection');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async (clearAuth: boolean) => {
    try {
      setDisconnecting(true);
      await api.disconnectAdminWhatsapp(clearAuth);
      onNotify(
        clearAuth
          ? isAr
            ? 'تم تسجيل الخروج وفصل رقم الواتساب المرسل'
            : 'WhatsApp sender logged out'
          : isAr
          ? 'تم إيقاف اتصال الواتساب مؤقتاً'
          : 'WhatsApp paused'
      );
      await loadStatus(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'تعذر فصل الاتصال' : 'Failed to disconnect');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testPhone.trim()) {
      onNotify(isAr ? 'أدخل رقم الهاتف المستلم للتجربة' : 'Enter recipient phone');
      return;
    }
    try {
      setSendingTest(true);
      const res = await api.sendAdminWhatsappTest({ phone: testPhone.trim(), message: testMessage.trim() });
      onNotify(isAr ? `تم إرسال الرسالة التجريبية بنجاح إلى ${res.sent_to}` : `Test message sent to ${res.sent_to}`);
      await loadStatus(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'فشل إرسال الرسالة التجريبية' : 'Failed to send test');
      await loadStatus(false);
    } finally {
      setSendingTest(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      setClearingLogs(true);
      await api.clearAdminWhatsappLogs();
      setConfirmClearLogs(false);
      onNotify(isAr ? 'تم مسح سجل رسائل الواتساب' : 'WhatsApp logs cleared');
      await loadStatus(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'تعذر مسح السجل' : 'Failed to clear logs');
    } finally {
      setClearingLogs(false);
    }
  };

  const handleRetryLog = async (logId: string) => {
    try {
      setRetryingLogId(logId);
      const res = await api.retryAdminWhatsappLog(logId);
      onNotify(isAr ? `تمت إعادة إرسال الرسالة بنجاح إلى ${res.sent_to}` : `Message resent to ${res.sent_to}`);
      await loadStatus(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : isAr ? 'فشل إعادة إرسال الرسالة' : 'Failed to resend message');
      await loadStatus(false);
    } finally {
      setRetryingLogId(null);
    }
  };

  const insertPlaceholder = (token: string) => {
    if (activeTemplateTab === 'merchant_template_ar') {
      setMerchantTemplate((v) => `${v}${v && !v.endsWith(' ') && !v.endsWith('\n') ? ' ' : ''}${token}`);
    } else if (activeTemplateTab === 'captain_template_ar') {
      setCaptainTemplate((v) => `${v}${v && !v.endsWith(' ') && !v.endsWith('\n') ? ' ' : ''}${token}`);
    } else {
      setServiceProviderTemplate((v) => `${v}${v && !v.endsWith(' ') && !v.endsWith('\n') ? ' ' : ''}${token}`);
    }
  };

  const statusMeta = (() => {
    if (transportMode !== 'baileys_qr') {
      return {
        label:
          transportMode === 'meta_cloud_api'
            ? isAr
              ? 'وضع Meta Cloud API الرسمي'
              : 'Meta Cloud API Mode'
            : isAr
            ? 'وضع البوابة الخارجية (Webhook)'
            : 'Webhook Gateway Mode',
        color: 'bg-sky-50 text-sky-700 border-sky-200',
      };
    }
    switch (connection.status) {
      case 'connected':
        return {
          label: connection.connected_phone
            ? isAr
              ? `متصل وجاهز للإرسال (${connection.connected_phone})`
              : `Connected (${connection.connected_phone})`
            : isAr
            ? 'متصل وجاهز للإرسال'
            : 'Connected',
          color: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        };
      case 'qr_ready':
        return { label: isAr ? 'بانتظار مسح رمز QR' : 'Waiting QR Scan', color: 'bg-amber-50 text-amber-700 border-amber-200' };
      case 'pairing_code_ready':
        return {
          label: isAr ? 'كود الربط جاهز للإدخال' : 'Pairing Code Ready',
          color: 'bg-amber-50 text-amber-700 border-amber-200',
        };
      case 'connecting':
        return { label: isAr ? 'جاري الاتصال بالواتساب...' : 'Connecting...', color: 'bg-sky-50 text-sky-700 border-sky-200' };
      case 'logged_out':
        return {
          label: isAr ? 'تم تسجيل الخروج — أعد الربط' : 'Logged Out',
          color: 'bg-rose-50 text-rose-700 border-rose-200',
        };
      case 'error':
        return { label: isAr ? 'يحتاج إعادة ربط' : 'Connection Error', color: 'bg-rose-50 text-rose-700 border-rose-200' };
      default:
        return { label: isAr ? 'غير متصل حالياً' : 'Disconnected', color: 'bg-zinc-100 text-zinc-700 border-zinc-200' };
    }
  })();

  if (loading) {
    return (
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-10 flex items-center justify-center gap-3 text-zinc-500">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
        <span className="text-sm font-medium">
          {isAr ? 'جاري تحميل مركز تحكم إشعارات الواتساب...' : 'Loading WhatsApp control center...'}
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Header Banner */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
            <MessageCircle className="w-6 h-6 text-emerald-600" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-zinc-900">
                {isAr ? 'سياسة إرسال طلبات الواتساب التلقائية لمقدمي الخدمة' : 'Automatic WhatsApp Provider Alerts'}
              </h2>
              <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${statusMeta.color}`}>
                {statusMeta.label}
              </span>
            </div>
            <p className="text-xs text-zinc-500 mt-1 max-w-2xl leading-relaxed">
              {isAr
                ? 'عند وصول أي طلب جديد للتاجر أو الكابتن أو فني الخدمات، يرسل الخادم رسالة واتساب تلقائية من الرقم المرسل المعتمد حتى لو كان تطبيق مقدم الخدمة مغلقاً، مع استثناء من فعّل وضع «مغلق» أو «غير متاح».'
                : 'Automatically alerts merchants, captains, and home service providers via WhatsApp even when their app is closed, respecting closed/offline status.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              const next = !isEnabled;
              setIsEnabled(next);
              void handleSaveSettings(next);
            }}
            disabled={saving}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold border transition flex items-center gap-2 ${
              isEnabled
                ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                : 'bg-zinc-100 text-zinc-700 border-zinc-200 hover:bg-zinc-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            {isEnabled
              ? isAr
                ? 'النظام مفعّل (إيقاف)'
                : 'System Active (Turn Off)'
              : isAr
              ? 'النظام متوقف (تفعيل الآن)'
              : 'System Paused (Enable)'}
          </button>

          <button
            type="button"
            onClick={() => void handleSaveSettings()}
            disabled={saving}
            className="px-4 py-2.5 rounded-xl text-xs font-bold bg-[#A92224] text-white hover:bg-[#8E1B1D] transition flex items-center gap-2 shadow-sm disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isAr ? 'حفظ الإعدادات' : 'Save Settings'}
          </button>
        </div>
      </div>

      {/* Diagnostic Alert Banner */}
      {(!isEnabled ||
        (transportMode === 'baileys_qr' && connection.status !== 'connected') ||
        (transportMode === 'meta_cloud_api' && (!metaPhoneNumberId.trim() || !metaAccessToken.trim())) ||
        (transportMode === 'webhook_gateway' && !gatewayUrl.trim())) && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <p className="font-bold">
                {transportMode === 'baileys_qr' && connection.status !== 'connected'
                  ? isAr
                    ? 'الإرسال التلقائي متوقف لأن رقم الواتساب المرسل غير مربوط بالخادم بعد'
                    : 'Auto-sending is waiting for WhatsApp sender linking'
                  : !isEnabled
                  ? isAr
                    ? 'نظام رسائل الواتساب التلقائية متوقف حالياً'
                    : 'Automatic WhatsApp notifications are paused'
                  : isAr
                  ? 'بيانات بوابة الإرسال غير مكتملة'
                  : 'Transport credentials incomplete'}
              </p>
              <p className="text-amber-800 leading-relaxed">
                {transportMode === 'baileys_qr' && connection.status !== 'connected'
                  ? isAr
                    ? 'اربط رقم الواتساب بالأسفل عبر «كود الهاتف (8 أرقام)» أو «توليد رمز QR للمسح»، وبمجرد إتمام الربط سيعمل الإرسال التلقائي فوراً.'
                    : 'Link the sender phone below via pairing code or QR scan to start auto-sending immediately.'
                  : !isEnabled
                  ? isAr
                    ? 'لن تُرسل إشعارات الطلبات الجديدة إلا بعد الضغط على «تفعيل النظام الآن».'
                    : 'New order alerts are skipped until you activate the system.'
                  : isAr
                  ? 'أكمل حقول الربط المطلوبة في بطاقة «إعداد الرقم المرسل وطريقة الربط» ثم احفظ الإعدادات.'
                  : 'Fill in the required transport fields and save settings.'}
              </p>
            </div>
          </div>
          {!isEnabled && (
            <button
              type="button"
              onClick={() => {
                setIsEnabled(true);
                void handleSaveSettings(true);
              }}
              disabled={saving}
              className="shrink-0 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" />
              {isAr ? 'تفعيل الإرسال التلقائي الآن' : 'Enable Auto-Sending'}
            </button>
          )}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 shadow-sm">
          <p className="text-xs text-zinc-500">{isAr ? 'إجمالي السجل المسجل' : 'Total Logged'}</p>
          <p className="text-2xl font-black text-zinc-900 mt-1">{stats.total}</p>
        </div>
        <div className="bg-white border border-emerald-200/70 rounded-2xl p-4 shadow-sm">
          <p className="text-xs text-emerald-700">{isAr ? 'تم الإرسال بنجاح' : 'Delivered'}</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{stats.sent_count}</p>
        </div>
        <div className="bg-white border border-amber-200/70 rounded-2xl p-4 shadow-sm">
          <p className="text-xs text-amber-700">{isAr ? 'تم التخطي (مغلق / غير متاح)' : 'Skipped (Unavailable)'}</p>
          <p className="text-2xl font-black text-amber-700 mt-1">{stats.skipped_count}</p>
        </div>
        <div className="bg-white border border-rose-200/70 rounded-2xl p-4 shadow-sm">
          <p className="text-xs text-rose-700">{isAr ? 'فشل الإرسال' : 'Failed'}</p>
          <p className="text-2xl font-black text-rose-700 mt-1">{stats.failed_count}</p>
        </div>
      </div>

      {/* Sender Number Policy + Availability Rules */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Sender Policy & Linking */}
        <div className="xl:col-span-7 bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-sm space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-zinc-100 pb-3.5">
            <div className="flex items-center gap-2.5">
              <Phone className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="text-sm font-bold text-zinc-900">
                  {isAr ? 'إعداد الرقم المرسل وطريقة الربط' : 'Sender Number Policy & Transport'}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  {isAr
                    ? 'حدد رقم الواتساب الذي ستخرج منه الرسائل التلقائية لجميع التجار والكباتن ومقدمي الخدمات'
                    : 'Configure the outbound WhatsApp sender number'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadStatus(false)}
              className="p-2 rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-50 transition"
              title={isAr ? 'تحديث الحالة' : 'Refresh'}
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                {isAr ? 'رقم الواتساب المرسل (برمز الدولة أو محلي)' : 'Sender WhatsApp Number'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={senderPhone}
                onChange={(e) => setSenderPhone(e.target.value)}
                placeholder="201012345678"
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                {isAr ? 'كود الدولة الافتراضي' : 'Default Country Code'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={defaultCountryCode}
                onChange={(e) => setDefaultCountryCode(e.target.value)}
                placeholder="20"
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Transport selector */}
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-2">
              {isAr ? 'طريقة الإرسال المعتمدة' : 'Transport Engine'}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'baileys_qr',
                    title: isAr ? 'ربط رقم واتساب مباشر' : 'Direct WhatsApp Link',
                    desc: isAr ? 'مسح QR أو كود 8 أرقام مجاناً' : 'QR Scan or Pairing Code',
                  },
                  {
                    id: 'meta_cloud_api',
                    title: 'Meta Cloud API',
                    desc: isAr ? 'واجهة واتساب الرسمية للأعمال' : 'Official WhatsApp Cloud API',
                  },
                  {
                    id: 'webhook_gateway',
                    title: isAr ? 'بوابة HTTP خارجية' : 'External Gateway',
                    desc: isAr ? 'ربط عبر API مخصص' : 'Custom Webhook API',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTransportMode(opt.id)}
                  className={`p-3 rounded-xl border text-right transition ${
                    transportMode === opt.id
                      ? 'bg-emerald-50/70 border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  <p className="text-xs font-bold text-zinc-900">{opt.title}</p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Mode-specific configuration */}
          {transportMode === 'baileys_qr' && (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleConnect('pairing_code')}
                  disabled={connecting}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition flex items-center gap-2 disabled:opacity-60"
                >
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                  {isAr ? 'ربط بكود الهاتف (8 أرقام)' : 'Link with Phone Code'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleConnect('qr')}
                  disabled={connecting}
                  className="px-3.5 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 transition flex items-center gap-2 disabled:opacity-60"
                >
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />}
                  {isAr ? 'توليد رمز QR للمسح' : 'Generate QR Code'}
                </button>

                {(connection.status === 'connected' || connection.has_saved_session) && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnect(true)}
                    disabled={disconnecting}
                    className="px-3.5 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold hover:bg-rose-100 transition flex items-center gap-2 disabled:opacity-60"
                  >
                    {disconnecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2Off className="w-4 h-4" />}
                    {isAr ? 'تسجيل خروج / تغيير الرقم' : 'Logout / Unlink'}
                  </button>
                )}
              </div>

              {connection.error && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 text-xs text-rose-700">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{connection.error}</span>
                </div>
              )}

              {connection.status === 'connected' && (
                <div className="flex items-center gap-3 rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-emerald-800">
                  <Link2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div className="text-xs">
                    <p className="font-bold">
                      {isAr ? 'الجلسة متصلة ونشطة الآن!' : 'WhatsApp session active!'}
                    </p>
                    <p className="mt-0.5 text-emerald-700">
                      {isAr
                        ? `الرقم المرسل النشط: ${connection.connected_phone || senderPhone || 'مربوط'} — تبقى الجلسة محفوظة تلقائياً حتى بعد إعادة تشغيل الخادم.`
                        : `Active sender: ${connection.connected_phone || senderPhone}`}
                    </p>
                  </div>
                </div>
              )}

              {connection.pairing_code && connection.status !== 'connected' && (
                <div className="rounded-xl bg-white border border-emerald-200 p-4 text-center space-y-2">
                  <p className="text-xs font-semibold text-zinc-600">
                    {isAr
                      ? 'افتح واتساب في الهاتف المرسل ← الإعدادات / القائمة ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف وأدخل الكود:'
                      : 'Enter this pairing code in WhatsApp Linked Devices:'}
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <span dir="ltr" className="text-2xl sm:text-3xl font-black tracking-[0.25em] text-emerald-700 font-mono">
                      {connection.pairing_code}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(connection.pairing_code || '');
                        onNotify(isAr ? 'تم نسخ كود الربط' : 'Code copied');
                      }}
                      className="p-2 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-zinc-600"
                      title={isAr ? 'نسخ' : 'Copy'}
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {connection.qr_data_url && connection.status !== 'connected' && (
                <div className="rounded-xl bg-white border border-zinc-200 p-4 flex flex-col items-center gap-2.5">
                  <p className="text-xs font-semibold text-zinc-700">
                    {isAr
                      ? 'امسح الكود التالي من واتساب الهاتف المرسل (الأجهزة المرتبطة):'
                      : 'Scan QR Code with WhatsApp Linked Devices:'}
                  </p>
                  <img
                    src={connection.qr_data_url}
                    alt="WhatsApp QR Code"
                    className="w-52 h-52 rounded-xl border border-zinc-200 p-1 bg-white"
                  />
                </div>
              )}
            </div>
          )}

          {transportMode === 'meta_cloud_api' && (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Phone Number ID</label>
                <input
                  type="text"
                  dir="ltr"
                  value={metaPhoneNumberId}
                  onChange={(e) => setMetaPhoneNumberId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Permanent Access Token</label>
                <input
                  type="password"
                  dir="ltr"
                  value={metaAccessToken}
                  onChange={(e) => setMetaAccessToken(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {isAr ? 'اسم القالب المعتمد (اختياري)' : 'Approved Template Name (Optional)'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={metaTemplateName}
                  onChange={(e) => setMetaTemplateName(e.target.value)}
                  placeholder="otlobha_provider_alert"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {isAr ? 'لغة القالب' : 'Template Language'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={metaLanguage}
                  onChange={(e) => setMetaLanguage(e.target.value)}
                  placeholder="ar"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono bg-white"
                />
              </div>
            </div>
          )}

          {transportMode === 'webhook_gateway' && (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {isAr ? 'رابط بوابة الإرسال (Webhook POST URL)' : 'Gateway POST URL'}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={gatewayUrl}
                  onChange={(e) => setGatewayUrl(e.target.value)}
                  placeholder="https://api.example.com/whatsapp/send"
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">Bearer Token / API Key</label>
                <input
                  type="password"
                  dir="ltr"
                  value={gatewayToken}
                  onChange={(e) => setGatewayToken(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono bg-white"
                />
              </div>
            </div>
          )}
        </div>

        {/* Right: Availability Policy + Role Toggles + Live Test */}
        <div className="xl:col-span-5 space-y-5">
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-sm space-y-3.5">
            <div className="flex items-center gap-2.5 border-b border-zinc-100 pb-3">
              <ShieldCheck className="w-5 h-5 text-[#A92224]" />
              <h3 className="text-sm font-bold text-zinc-900">
                {isAr ? 'سياسة التوافر والفئات المستهدفة' : 'Availability & Target Rules'}
              </h3>
            </div>

            <label className="flex items-start justify-between gap-3 p-3 rounded-xl border border-amber-200 bg-amber-50/50 cursor-pointer">
              <div>
                <p className="text-xs font-bold text-zinc-900">
                  {isAr ? 'عدم الإرسال للمغلق أو غير المتاح' : 'Skip Closed / Unavailable Providers'}
                </p>
                <p className="text-[11px] text-zinc-600 mt-0.5">
                  {isAr
                    ? 'إذا كان التاجر مغلقاً أو الكابتن/مقدم الخدمة مفعّل وضع «غير متاح»، يتم تخطي الإرسال وتسجيل السبب.'
                    : 'Respects merchant is_open_now, captain availability_status, and provider is_available.'}
                </p>
              </div>
              <input
                type="checkbox"
                checked={respectAvailability}
                onChange={(e) => setRespectAvailability(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#A92224]"
              />
            </label>

            <div className="space-y-2">
              <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-zinc-200 cursor-pointer hover:bg-zinc-50">
                <span className="flex items-center gap-2 text-xs font-semibold text-zinc-800">
                  <Store className="w-4 h-4 text-emerald-600" />
                  {isAr ? 'إشعار التجار والصيدليات بالطلبات الجديدة' : 'Notify Merchants & Pharmacies'}
                </span>
                <input
                  type="checkbox"
                  checked={notifyMerchants}
                  onChange={(e) => setNotifyMerchants(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-zinc-200 cursor-pointer hover:bg-zinc-50">
                <span className="flex items-center gap-2 text-xs font-semibold text-zinc-800">
                  <Truck className="w-4 h-4 text-sky-600" />
                  {isAr ? 'إشعار الكباتن (التوصيل، المشاوير، الطرود، النقل، السفر)' : 'Notify Captains (All Tasks)'}
                </span>
                <input
                  type="checkbox"
                  checked={notifyCaptains}
                  onChange={(e) => setNotifyCaptains(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-zinc-200 cursor-pointer hover:bg-zinc-50">
                <span className="flex items-center gap-2 text-xs font-semibold text-zinc-800">
                  <Wrench className="w-4 h-4 text-amber-600" />
                  {isAr ? 'إشعار مقدمي الخدمات المنزلية والصنايعية' : 'Notify Home Service Providers'}
                </span>
                <input
                  type="checkbox"
                  checked={notifyServiceProviders}
                  onChange={(e) => setNotifyServiceProviders(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-zinc-200 cursor-pointer hover:bg-zinc-50">
                <span className="text-xs font-semibold text-zinc-800">
                  {isAr ? 'إرسال تنبيه للطلبات المفتوحة للكباتن المتاحين' : 'Broadcast Unassigned Tasks to Available Captains'}
                </span>
                <input
                  type="checkbox"
                  checked={broadcastUnassignedCaptains}
                  onChange={(e) => setBroadcastUnassignedCaptains(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
              </label>

              <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-zinc-200 bg-zinc-50/50">
                <span className="text-xs font-semibold text-zinc-700">
                  {isAr ? 'أقصى عدد مستلمين في البث المفتوح' : 'Max Broadcast Recipients'}
                </span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={maxBroadcastRecipients}
                  onChange={(e) => setMaxBroadcastRecipients(Math.max(1, Math.min(30, Number(e.target.value) || 8)))}
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs font-bold text-center bg-white"
                />
              </div>
            </div>
          </div>

          {/* Live Test Form */}
          <form onSubmit={handleSendTest} className="bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2 border-b border-zinc-100 pb-2.5">
              <Send className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-zinc-900">
                {isAr ? 'إرسال رسالة واتساب تجريبية' : 'Send Test WhatsApp Message'}
              </h3>
            </div>
            <input
              type="text"
              dir="ltr"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="01012345678"
              className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs font-mono"
            />
            <textarea
              rows={2}
              value={testMessage}
              onChange={(e) => setTestMessage(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-xs"
            />
            <button
              type="submit"
              disabled={sendingTest}
              className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {sendingTest ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {isAr ? 'إرسال رسالة اختبار الآن' : 'Send Test Now'}
            </button>
          </form>
        </div>
      </div>

      {/* Message Templates Editor */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-zinc-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-zinc-900">
              {isAr ? 'قوالب رسائل الواتساب التلقائية' : 'WhatsApp Message Templates'}
            </h3>
            <p className="text-[11px] text-zinc-500">
              {isAr ? 'خصص نص الرسالة التي تصل لكل فئة واضغط على المتغيرات لإدراجها تلقائياً' : 'Customize alert templates'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'merchant_template_ar', label: isAr ? 'قالب التاجر / الصيدلية' : 'Merchant' },
                { id: 'captain_template_ar', label: isAr ? 'قالب الكابتن' : 'Captain' },
                { id: 'service_provider_template_ar', label: isAr ? 'قالب مقدم الخدمة' : 'Service Provider' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTemplateTab(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  activeTemplateTab === tab.id
                    ? 'bg-[#A92224] text-white'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-zinc-500 font-semibold ml-1">
            {isAr ? 'المتغيرات المتاحة:' : 'Placeholders:'}
          </span>
          {TEMPLATE_PLACEHOLDERS[activeTemplateTab].map((tok) => (
            <button
              key={tok}
              type="button"
              onClick={() => insertPlaceholder(tok)}
              className="px-2 py-1 rounded-lg bg-zinc-100 hover:bg-emerald-50 hover:text-emerald-700 text-[11px] font-mono border border-zinc-200 transition"
            >
              {tok}
            </button>
          ))}
        </div>

        <textarea
          rows={6}
          value={
            activeTemplateTab === 'merchant_template_ar'
              ? merchantTemplate
              : activeTemplateTab === 'captain_template_ar'
              ? captainTemplate
              : serviceProviderTemplate
          }
          onChange={(e) => {
            const val = e.target.value;
            if (activeTemplateTab === 'merchant_template_ar') setMerchantTemplate(val);
            else if (activeTemplateTab === 'captain_template_ar') setCaptainTemplate(val);
            else setServiceProviderTemplate(val);
          }}
          className="w-full px-4 py-3 rounded-xl border border-zinc-200 text-xs leading-relaxed font-sans focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
        />
      </div>

      {/* Delivery Logs Table */}
      <div className="bg-white border border-zinc-200/80 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-zinc-900">
              {isAr ? 'سجل رسائل الواتساب المرسلة والمتخطاة' : 'WhatsApp Delivery & Skip Logs'}
            </h3>
            <p className="text-[11px] text-zinc-500">
              {isAr ? 'يوضح آخر الرسائل وحالات التخطي بسبب إغلاق التاجر أو عدم توفر الكابتن' : 'Recent outbound messages'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadStatus(false)}
              className="px-3 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isAr ? 'تحديث' : 'Refresh'}
            </button>
            {!confirmClearLogs ? (
              <button
                type="button"
                onClick={() => setConfirmClearLogs(true)}
                disabled={logs.length === 0}
                className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isAr ? 'مسح السجل' : 'Clear Logs'}
              </button>
            ) : (
              <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1">
                <span className="text-[11px] font-bold text-rose-700">{isAr ? 'تأكيد المسح؟' : 'Confirm?'}</span>
                <button
                  type="button"
                  onClick={() => void handleClearLogs()}
                  disabled={clearingLogs}
                  className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                >
                  {clearingLogs ? '...' : isAr ? 'نعم' : 'Yes'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearLogs(false)}
                  className="px-2 py-1 rounded-lg bg-white text-zinc-700 text-[11px] font-bold border border-zinc-200"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead>
              <tr className="border-b border-zinc-200 text-zinc-500">
                <th className="py-2.5 px-3 font-semibold">{isAr ? 'المستلم' : 'Recipient'}</th>
                <th className="py-2.5 px-3 font-semibold">{isAr ? 'المرجع' : 'Ref'}</th>
                <th className="py-2.5 px-3 font-semibold">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-2.5 px-3 font-semibold">{isAr ? 'التفاصيل / السبب' : 'Message / Reason'}</th>
                <th className="py-2.5 px-3 font-semibold">{isAr ? 'الوقت' : 'Time'}</th>
                <th className="py-2.5 px-3 font-semibold">{isAr ? 'إجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-zinc-400">
                    {isAr ? 'لا توجد رسائل مسجلة بعد' : 'No logs yet'}
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id} className="hover:bg-zinc-50/70">
                    <td className="py-2.5 px-3">
                      <p className="font-bold text-zinc-900">{row.recipient_name || '-'}</p>
                      <p dir="ltr" className="text-[11px] font-mono text-zinc-500">
                        {row.recipient_phone} ({row.recipient_role})
                      </p>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-zinc-700">
                      #{row.reference_number || row.reference_id || '-'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          row.status === 'sent'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : row.status === 'skipped_unavailable'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : row.status === 'skipped_disabled'
                            ? 'bg-orange-50 text-orange-700 border-orange-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {row.status === 'sent'
                          ? isAr
                            ? 'تم الإرسال'
                            : 'Sent'
                          : row.status === 'skipped_unavailable'
                          ? isAr
                            ? 'تم التخطي (مغلق/غير متاح)'
                            : 'Skipped'
                          : row.status === 'skipped_disabled'
                          ? isAr
                            ? 'متوقف — لم يُرسل'
                            : 'Paused'
                          : isAr
                          ? 'فشل'
                          : 'Failed'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 max-w-xs">
                      <p className="text-zinc-700 line-clamp-2">
                        {row.error_message ? row.error_message : row.message_text}
                      </p>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-zinc-500 whitespace-nowrap" dir="ltr">
                      {row.created_at}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {row.status !== 'sent' ? (
                        <button
                          type="button"
                          onClick={() => void handleRetryLog(row.id)}
                          disabled={retryingLogId === row.id}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold hover:bg-emerald-100 transition inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {retryingLogId === row.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3 h-3" />
                          )}
                          {isAr ? 'إعادة إرسال' : 'Retry'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-zinc-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
