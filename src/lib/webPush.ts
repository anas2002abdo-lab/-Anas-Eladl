// Customer website Web Push: real VAPID subscription so notifications
// arrive with the site closed (أنس 2026-12-24), tied to the signed-in
// customer account on the server.
import { api } from './api.ts';

export type WebPushState =
  | 'unsupported'
  | 'denied'
  | 'default'
  | 'enabled'
  | 'disabled';

export type WebPushSupportReason =
  | 'ok'
  | 'insecure-context'
  | 'no-notification'
  | 'no-service-worker'
  | 'no-push-manager';

export interface WebPushSupport {
  supported: boolean;
  reason: WebPushSupportReason;
  /** Arabic explanation shown to the customer instead of a blanket
   *  "browser does not support notifications". */
  messageAr: string;
}

export interface WebPushEnv {
  isSecureContext: boolean;
  hasNotification: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
}

export function currentWebPushEnv(): WebPushEnv {
  return {
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext === true,
    hasNotification: typeof window !== 'undefined' && 'Notification' in window,
    hasServiceWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    hasPushManager: typeof window !== 'undefined' && 'PushManager' in window,
  };
}

/**
 * Granular support diagnosis (أنس 2026-12-24: «مشتغلش ومطلبش حاجة»).
 * The old check collapsed every missing piece into "unsupported" and the
 * button dead-ended without ever asking for permission, so a browser
 * missing only PushManager (e.g. some Android vendor browsers) looked
 * identical to one with no notifications at all. Each missing piece now
 * gets its own honest Arabic message, and only a browser with no
 * Notification API at all is truly unsupported.
 */
export function diagnoseWebPushSupport(env: WebPushEnv): WebPushSupport {
  if (!env.isSecureContext) {
    return {
      supported: false,
      reason: 'insecure-context',
      messageAr: 'الإشعارات محتاجة رابط آمن https، افتح الموقع من رابطه الرسمي',
    };
  }
  if (!env.hasNotification) {
    return {
      supported: false,
      reason: 'no-notification',
      messageAr: 'المتصفح ده ما فيهوش إشعارات، افتح الموقع في Chrome على موبايلك',
    };
  }
  if (!env.hasServiceWorker) {
    return {
      supported: false,
      reason: 'no-service-worker',
      messageAr: 'المتصفح ده ما يقدرش يستقبل إشعارات والموقع مقفول، افتح الموقع في Chrome على موبايلك',
    };
  }
  if (!env.hasPushManager) {
    return {
      supported: false,
      reason: 'no-push-manager',
      messageAr: 'المتصفح ده ما بيدعمش إشعارات المواقع، افتح الموقع في Chrome على موبايلك عشان توصلك',
    };
  }
  return { supported: true, reason: 'ok', messageAr: '' };
}

export class WebPushError extends Error {
  readonly reason: WebPushSupportReason | 'permission-denied' | 'subscribe-failed' | 'server-failed';
  constructor(reason: WebPushError['reason'], messageAr: string) {
    super(messageAr);
    this.name = 'WebPushError';
    this.reason = reason;
  }
}

export function isWebPushSupported(): boolean {
  return diagnoseWebPushSupport(currentWebPushEnv()).supported;
}

async function pushRegistration(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register('/push-sw.js', { scope: '/push/' });
}

/**
 * Wait until the push registration itself has an active worker.
 * navigator.serviceWorker.ready must NOT be used here: it resolves with
 * the registration whose scope matches the page (the PWA worker on /),
 * not the /push/ registration, and hangs forever when no PWA worker is
 * active yet — which silently stalled enabling after permission.
 */
async function waitForActiveWorker(
  registration: ServiceWorkerRegistration,
  timeoutMs = 10000
): Promise<void> {
  if (registration.active) return;
  const worker = registration.installing || registration.waiting;
  if (!worker) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated' || worker.state === 'redundant') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

export async function getWebPushState(): Promise<WebPushState> {
  const support = diagnoseWebPushSupport(currentWebPushEnv());
  if (!support.supported) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'default';
  try {
    const registration = await pushRegistration();
    const subscription = await registration.pushManager.getSubscription();
    return subscription ? 'enabled' : 'disabled';
  } catch {
    return 'disabled';
  }
}

/**
 * If permission was already granted and a subscription exists, re-register
 * it with the server under the currently signed-in customer. This covers
 * account switching on the same browser and subscription rotation.
 */
export async function syncWebPushSubscription(): Promise<WebPushState> {
  const state = await getWebPushState();
  if (state !== 'enabled') return state;
  try {
    const registration = await pushRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await api.subscribeWebPush(subscription.toJSON(), navigator.userAgent.slice(0, 120));
    }
  } catch {
    // Server sync retries on next login/visit; the subscription itself is live.
  }
  return state;
}

export const WEB_PUSH_ASKED_KEY = 'otlobha:web-push-asked';

/**
 * Auto-prompt on first entry (أنس: «اول ما يخش الموقع يجيله طلب الاذن»).
 * Only when permission is still undecided, the browser can actually
 * receive push, and we have never asked on this browser before — a
 * refusal or dismissal is never re-asked on later entries; the menu
 * button stays for manual enabling.
 */
export function shouldAutoPromptWebPush(input: {
  permission: NotificationPermission | 'unsupported';
  alreadyAsked: boolean;
  supported: boolean;
}): boolean {
  return input.supported && !input.alreadyAsked && input.permission === 'default';
}

/**
 * Ask permission and create the browser subscription. Works for guests
 * too (the VAPID public key endpoint is public); linking the
 * subscription to the account happens on sign-in via
 * syncWebPushSubscription.
 */
export async function requestWebPushPermissionAndSubscribe(): Promise<
  'granted' | 'denied' | 'default'
> {
  const env = currentWebPushEnv();
  const support = diagnoseWebPushSupport(env);
  // No Notification API at all: there is no permission prompt to show.
  if (support.reason === 'no-notification' || support.reason === 'insecure-context') {
    throw new WebPushError(support.reason, support.messageAr);
  }
  // Ask for permission FIRST, synchronously inside the click gesture,
  // before any await (service worker registration, server key fetch)
  // can break the user-gesture chain on Android Chrome. This runs even
  // when PushManager is missing, so the customer actually sees the
  // prompt instead of a dead "unsupported" label.
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'default';
  if (!support.supported) {
    throw new WebPushError(support.reason, support.messageAr);
  }
  let publicKey: string;
  try {
    ({ public_key: publicKey } = await api.getWebPushPublicKey());
  } catch {
    throw new WebPushError(
      'server-failed',
      'إذن الإشعارات اتوافق عليه، بس السيرفر ما ردش بمفتاح الإشعارات، جرّب تاني بعد شوية'
    );
  }
  try {
    const registration = await pushRegistration();
    await waitForActiveWorker(registration);
    const existing = await registration.pushManager.getSubscription();
    if (!existing) {
      await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    }
  } catch (err) {
    if (err instanceof WebPushError) throw err;
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new WebPushError(
      'subscribe-failed',
      `تعذر اشتراك المتصفح في الإشعارات${detail}، جرّب تاني أو افتح الموقع في Chrome`
    );
  }
  return 'granted';
}

export async function enableWebPush(): Promise<WebPushState> {
  const result = await requestWebPushPermissionAndSubscribe();
  if (result !== 'granted') return result;
  try {
    const registration = await pushRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) throw new Error('no subscription');
    await api.subscribeWebPush(subscription.toJSON(), navigator.userAgent.slice(0, 120));
  } catch {
    throw new WebPushError(
      'server-failed',
      'المتصفح اشترك في الإشعارات، بس تسجيل الاشتراك على السيرفر فشل، جرّب تاني'
    );
  }
  return 'enabled';
}

export async function disableWebPush(): Promise<WebPushState> {
  if (!isWebPushSupported()) return 'unsupported';
  try {
    const registration = await pushRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await api.unsubscribeWebPush(subscription.endpoint).catch(() => undefined);
      await subscription.unsubscribe();
    }
  } catch {
    // Even if the server call fails, the browser subscription is dropped
    // below/above and expired endpoints are cleaned on send.
  }
  return Notification.permission === 'denied' ? 'denied' : 'disabled';
}
