import React, { useEffect, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';

interface AccountDeletionModalProps {
  open: boolean;
  onClose: () => void;
  accountType: 'customer' | 'merchant' | 'captain';
  isAr?: boolean;
  onDeleted: (referenceCode: string, message?: string) => void;
}

export const AccountDeletionModal: React.FC<AccountDeletionModalProps> = ({
  open,
  onClose,
  accountType,
  isAr = true,
  onDeleted,
}) => {
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [requiresPassword, setRequiresPassword] = useState(true);
  const [authProvider, setAuthProvider] = useState<'google' | 'email' | 'phone'>('email');
  const [blockers, setBlockers] = useState<Array<{ code: string; message_ar: string }>>([]);
  const [password, setPassword] = useState('');
  const [confirmationText, setConfirmationText] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPassword('');
    setConfirmationText('');
    setReason('');
    setConfirmed(false);
    setError(null);
    setLoadingInfo(true);
    api
      .getAccountDeletionInfo()
      .then((info) => {
        setRequiresPassword(info.requires_password !== false);
        setAuthProvider(info.auth_provider || (info.requires_password === false ? 'google' : 'email'));
        setBlockers(Array.isArray(info.blockers) ? info.blockers : []);
      })
      .catch(() => {
        setRequiresPassword(true);
        setAuthProvider('email');
        setBlockers([]);
      })
      .finally(() => setLoadingInfo(false));
  }, [open]);

  if (!open) return null;

  const titleLabel =
    accountType === 'captain'
      ? isAr
        ? 'حذف حساب الكابتن نهائيًا'
        : 'Permanently Delete Captain Account'
      : accountType === 'merchant'
        ? isAr
          ? 'حذف حساب التاجر نهائيًا'
          : 'Permanently Delete Merchant Account'
        : isAr
          ? 'حذف الحساب نهائيًا'
          : 'Permanently Delete Account';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmed || blockers.length > 0) return;
    if (requiresPassword && !password.trim()) {
      setError(isAr ? 'يرجى إدخال كلمة المرور الحالية لتأكيد الهوية' : 'Please enter your current password');
      return;
    }
    if (!requiresPassword && !confirmationText.trim()) {
      setError(isAr ? 'يرجى كتابة عبارة «حذف حسابي» للتأكيد' : 'Please type "DELETE" to confirm');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.deleteMyAccount({
        password: requiresPassword ? password : undefined,
        confirmation_text: requiresPassword ? 'حذف حسابي' : confirmationText.trim(),
        reason: reason.trim() || undefined,
      });
      onDeleted(res.reference_code || '', res.message);
    } catch (err) {
      setError((err as Error).message || (isAr ? 'تعذر حذف الحساب حاليًا' : 'Failed to delete account'));
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-rose-50/70">
          <div className="flex items-center gap-2 text-rose-800">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h3 className="text-sm font-extrabold">{titleLabel}</h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-white/80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-900 space-y-1.5 leading-relaxed">
            <p className="font-bold">
              {isAr ? 'تحذير: هذا الإجراء نهائي ولا يمكن التراجع عنه.' : 'Warning: This action is permanent and cannot be undone.'}
            </p>
            <p>
              {isAr
                ? '• سيتم حذف حسابك وبياناتك الشخصية وجلسات الدخول ورموز الإشعارات والمحادثات غير القانونية والملفات المحلية والسحابية وهوية Firebase المرتبطة به نهائيًا.'
                : '• Your account, personal details, sessions, push tokens, non-legal chats, local/cloud files, and linked Firebase identity will be permanently deleted.'}
            </p>
            <p>
              {isAr
                ? '• تُحفظ سجلات الطلبات والفواتير المالية فقط بصورة مجهولة الهوية حتى 5 سنوات للامتثال القانوني والضريبي، بينما تُحذف تجزئة IP بعد 90 يومًا وسجل الامتثال بعد 180 يومًا تلقائيًا.'
                : '• Only legally required order/invoice records are retained anonymized for up to 5 years; IP hashes scrub after 90 days and compliance receipts purge after 180 days.'}
            </p>
          </div>

          {loadingInfo ? (
            <p className="text-xs text-slate-500 text-center py-2">
              {isAr ? 'جاري التحقق من حالة الحساب...' : 'Checking account eligibility...'}
            </p>
          ) : blockers.length > 0 ? (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1">
              {blockers.map((b, i) => (
                <p key={i} className="text-xs font-semibold text-amber-900">
                  • {b.message_ar}
                </p>
              ))}
            </div>
          ) : (
            <>
              {requiresPassword ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'كلمة المرور الحالية لتأكيد الهوية' : 'Current Password'}
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={isAr ? 'أدخل كلمة المرور' : 'Enter password'}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-rose-600"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  {authProvider === 'google' && (
                    <p className="text-[11px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                      {isAr
                        ? 'هذا الحساب مسجّل عبر Google بدون كلمة مرور محلية؛ أدخل عبارة التأكيد لإتمام الحذف.'
                        : 'This account uses Google Sign-In without a local password. Enter the confirmation phrase below.'}
                    </p>
                  )}
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'اكتب عبارة «حذف حسابي» للتأكيد النهائي' : 'Type "DELETE" to confirm'}
                  </label>
                  <input
                    type="text"
                    required
                    value={confirmationText}
                    onChange={(e) => setConfirmationText(e.target.value)}
                    placeholder={isAr ? 'حذف حسابي' : 'DELETE'}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-rose-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isAr ? 'سبب الحذف (اختياري)' : 'Reason (optional)'}
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={isAr ? 'اختياري' : 'Optional'}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-rose-700 shrink-0"
                />
                <span className="font-semibold">
                  {isAr
                    ? 'أقرّ برغبتي في حذف حسابي نهائيًا وأتفهم عدم إمكانية استرجاعه.'
                    : 'I confirm I want to permanently delete my account.'}
                </span>
              </label>

              {error && (
                <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={!confirmed || submitting}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-extrabold"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {submitting
                      ? isAr
                        ? 'جاري الحذف...'
                        : 'Deleting...'
                      : isAr
                        ? 'حذف الحساب نهائيًا'
                        : 'Delete Permanently'}
                  </span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
};
