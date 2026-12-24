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

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function pushRegistration(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register('/push-sw.js', { scope: '/push/' });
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
  if (!isWebPushSupported()) return 'unsupported';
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

export async function enableWebPush(): Promise<WebPushState> {
  if (!isWebPushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'default';
  const { public_key: publicKey } = await api.getWebPushPublicKey();
  const registration = await pushRegistration();
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    });
  }
  await api.subscribeWebPush(subscription.toJSON(), navigator.userAgent.slice(0, 120));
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
