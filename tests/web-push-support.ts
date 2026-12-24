// Web Push support diagnosis + permission-first enable flow
// (أنس 2026-12-24: «مشتغلش ومطلبش حاجة»).
// Run: npx tsx tests/web-push-support.ts
import {
  diagnoseWebPushSupport,
  shouldAutoPromptWebPush,
  type WebPushEnv,
} from '../src/lib/webPush.ts';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

const full: WebPushEnv = {
  isSecureContext: true,
  hasNotification: true,
  hasServiceWorker: true,
  hasPushManager: true,
};

// Android Chrome: everything present -> supported, no message.
const chrome = diagnoseWebPushSupport(full);
assert(chrome.supported && chrome.reason === 'ok', 'Chrome env must be supported');

// Each missing piece gets its own reason + Arabic message, never a
// blanket "unsupported" that hides the real cause.
const cases: Array<[Partial<WebPushEnv>, string]> = [
  [{ isSecureContext: false }, 'insecure-context'],
  [{ hasNotification: false }, 'no-notification'],
  [{ hasServiceWorker: false }, 'no-service-worker'],
  [{ hasPushManager: false }, 'no-push-manager'],
];
for (const [patch, reason] of cases) {
  const result = diagnoseWebPushSupport({ ...full, ...patch });
  assert(!result.supported, `${reason} must be unsupported`);
  assert(result.reason === reason, `expected ${reason}, got ${result.reason}`);
  assert(result.messageAr.length > 10, `${reason} must carry an Arabic explanation`);
  assert(
    !result.messageAr.includes('لا يدعم الإشعارات'),
    `${reason} must not use the old blanket message`
  );
}

// Vendor browser without PushManager must be told to use Chrome.
assert(
  diagnoseWebPushSupport({ ...full, hasPushManager: false }).messageAr.includes('Chrome'),
  'no-push-manager message must guide to Chrome'
);

// Permission is requested FIRST on click, even when PushManager is
// missing, so the customer actually sees the prompt. Mock the browser
// globals, then import enableWebPush fresh.
let permissionRequested = false;
const g = globalThis as Record<string, unknown>;
g.window = { isSecureContext: true, Notification: undefined, atob: (s: string) => Buffer.from(s, 'base64').toString('binary') };
g.Notification = {
  permission: 'default',
  requestPermission: async () => {
    permissionRequested = true;
    return 'granted';
  },
};
(g.window as Record<string, unknown>).Notification = g.Notification;
Object.defineProperty(globalThis, 'navigator', {
  value: { userAgent: 'test', serviceWorker: { register: async () => ({}) } },
  configurable: true,
});

const { enableWebPush, WebPushError } = await import('../src/lib/webPush.ts');
let caught: unknown = null;
try {
  await enableWebPush();
} catch (err) {
  caught = err;
}
assert(permissionRequested, 'enableWebPush must request permission even without PushManager');
assert(caught instanceof WebPushError, 'missing PushManager must throw WebPushError');
assert(
  (caught as InstanceType<typeof WebPushError>).reason === 'no-push-manager',
  'error reason must name the real cause'
);
assert(
  (caught as Error).message.includes('Chrome'),
  'error message must guide the customer to Chrome'
);

// Auto-prompt on first entry: only undecided + supported + never asked.
assert(
  shouldAutoPromptWebPush({ permission: 'default', alreadyAsked: false, supported: true }),
  'first entry with undecided permission must auto-prompt'
);
assert(
  !shouldAutoPromptWebPush({ permission: 'default', alreadyAsked: true, supported: true }),
  'must never re-ask after refusal/dismissal'
);
assert(
  !shouldAutoPromptWebPush({ permission: 'denied', alreadyAsked: false, supported: true }),
  'denied permission must not auto-prompt'
);
assert(
  !shouldAutoPromptWebPush({ permission: 'granted', alreadyAsked: false, supported: true }),
  'granted permission needs no prompt'
);
assert(
  !shouldAutoPromptWebPush({ permission: 'default', alreadyAsked: false, supported: false }),
  'unsupported browser must not auto-prompt'
);

console.log('web-push-support: ALL PASS');
