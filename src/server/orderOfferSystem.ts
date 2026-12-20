// Order offer system (Anas, 2026-12-20): an auto-dispatched order is
// OFFERED to one captain for a limited time. If he accepts, it is his.
// If he rejects or the time runs out, the order automatically rotates
// to the next eligible captain. If there is no other eligible captain
// (e.g. he is the only one), an urgent alert goes to admin.
//
// Zone rule (same day): captains are based in Manzala and deliver to
// every zone at the app's pricing, so rotation uses runSmartDispatch
// with no zone restriction at all — only availability and financial
// eligibility (cash cap / wallet) exclude a captain, plus captains who
// already rejected or timed out on this order.
import { db } from './db.ts';
import { runSmartDispatch } from './engines.ts';
import { createOrUpdateAdminAlert, recordOrderDispatchAttempt } from './adminOpsSystem.ts';

export interface OrderOfferDeps {
  /** Urgent push to the offered captain (floating window). */
  notifyCaptainOffer: (params: {
    orderId: string;
    orderNumber: string;
    captainId: string;
    captainName: string;
    merchantName: string;
    timeoutSec: number;
  }) => void;
  /** Broadcast hook for admin/captain rooms. */
  broadcast?: (rooms: string[], payload: Record<string, unknown>) => void;
  /** Dedicated-captain restriction for the order's merchant(s), if any. */
  getAllowedCaptainIds?: (orderId: string) => string[] | undefined;
}

export function ensureOrderOfferSchema(): void {
  const cols = db.prepare("PRAGMA table_info('orders')").all() as Array<{ name: string }>;
  const has = (name: string) => cols.some((c) => c.name === name);
  if (!has('captain_offer_status')) {
    db.exec('ALTER TABLE orders ADD COLUMN captain_offer_status TEXT');
  }
  if (!has('captain_offer_expires_at')) {
    db.exec('ALTER TABLE orders ADD COLUMN captain_offer_expires_at TEXT');
  }
  // Anas chose a 90-second captain acceptance window (2026-12-20).
  // Apply it once to the live dispatch settings; afterwards admin can
  // change مهلة رد الكابتن freely and restarts will not override it.
  db.exec(
    `CREATE TABLE IF NOT EXISTS order_offer_migrations (
       key TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`
  );
  const applied = db
    .prepare("SELECT key FROM order_offer_migrations WHERE key = 'offer_timeout_90s'")
    .get();
  if (!applied) {
    try {
      db.prepare("UPDATE dispatch_config SET offer_timeout_sec = 90 WHERE id = 'default'").run();
    } catch {
      // dispatch_config not initialized yet; seed default is 90
    }
    db.prepare("INSERT INTO order_offer_migrations (key) VALUES ('offer_timeout_90s')").run();
  }
}

/**
 * Seconds a captain has to accept an offered order: 90 seconds (دقيقة
 * ونص) as chosen by Anas. Controlled by admin in dispatch settings
 * (مهلة رد الكابتن) — dispatch_config.offer_timeout_sec.
 */
export function getOrderOfferTimeoutSec(): number {
  try {
    const row = db
      .prepare("SELECT offer_timeout_sec FROM dispatch_config WHERE id = 'default'")
      .get() as { offer_timeout_sec?: number } | undefined;
    const value = Number(row?.offer_timeout_sec);
    if (Number.isFinite(value) && value > 0) return Math.max(10, Math.min(180, Math.round(value)));
  } catch {
    // dispatch_config not initialized yet
  }
  return 90;
}

/** Captains who already rejected or timed out on this order. */
export function getOrderOfferExcludedCaptainIds(orderId: string): string[] {
  try {
    const rows = db
      .prepare(
        `SELECT DISTINCT captain_id FROM order_dispatch_attempts
         WHERE order_id = ? AND captain_id IS NOT NULL AND status IN ('rejected', 'timeout')`
      )
      .all(orderId) as Array<{ captain_id: string }>;
    return rows.map((r) => String(r.captain_id));
  } catch {
    return [];
  }
}

const offerTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearOfferTimer(orderId: string): void {
  const timer = offerTimers.get(orderId);
  if (timer) {
    clearTimeout(timer);
    offerTimers.delete(orderId);
  }
}

function scheduleOfferExpiry(orderId: string, timeoutSec: number, deps: OrderOfferDeps): void {
  clearOfferTimer(orderId);
  const timer = setTimeout(() => {
    offerTimers.delete(orderId);
    try {
      expireOrderOffer(orderId, deps);
    } catch (err) {
      console.warn('[OrderOffer] expiry failed:', err instanceof Error ? err.message : err);
    }
  }, timeoutSec * 1000 + 250);
  if (typeof timer.unref === 'function') timer.unref();
  offerTimers.set(orderId, timer);
}

function getOrder(orderId: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | Record<string, unknown>
    | undefined;
}

/**
 * Offer the order to a captain: he becomes the assigned captain with a
 * pending offer and a deadline. Returns false if the order already has
 * a captain (someone else won the race).
 */
export function offerOrderToCaptain(params: {
  orderId: string;
  captainId: string;
  captainName: string;
  triggeredBy?: string;
  timeoutSecOverride?: number;
  deps: OrderOfferDeps;
}): { offered: boolean; timeoutSec: number; expiresAt: string } {
  ensureOrderOfferSchema();
  const timeoutSec = params.timeoutSecOverride ?? getOrderOfferTimeoutSec();
  const expiresAt = new Date(Date.now() + timeoutSec * 1000).toISOString();
  const upd = db
    .prepare(
      `UPDATE orders
       SET captain_id = ?, captain_name = ?,
           captain_assigned_at = COALESCE(captain_assigned_at, datetime('now')),
           captain_offer_status = 'offered', captain_offer_expires_at = ?
       WHERE id = ? AND captain_id IS NULL
         AND status NOT IN ('delivered', 'cancelled')`
    )
    .run(params.captainId, params.captainName, expiresAt, params.orderId);
  if (upd.changes === 0) return { offered: false, timeoutSec, expiresAt };

  recordOrderDispatchAttempt({
    orderId: params.orderId,
    captainId: params.captainId,
    captainName: params.captainName,
    status: 'offered',
    reason: `عرض الطلب على الكابتن بمهلة موافقة ${timeoutSec} ثانية`,
    triggeredBy: params.triggeredBy || 'auto_dispatch',
  });

  const order = getOrder(params.orderId);
  params.deps.notifyCaptainOffer({
    orderId: params.orderId,
    orderNumber: String(order?.order_number || params.orderId),
    captainId: params.captainId,
    captainName: params.captainName,
    merchantName: String(order?.merchant_name || 'المتجر'),
    timeoutSec,
  });
  params.deps.broadcast?.(['admins', 'admin:all', `captain:${params.captainId}`], {
    type: 'order:offered',
    order_id: params.orderId,
    order_number: String(order?.order_number || ''),
    captain_id: params.captainId,
    captain_name: params.captainName,
    offer_timeout_sec: timeoutSec,
    offer_expires_at: expiresAt,
  });
  scheduleOfferExpiry(params.orderId, timeoutSec, params.deps);
  return { offered: true, timeoutSec, expiresAt };
}

/** Start the offer deadline for a captain already written on the order
 * by an assign-best path (merchant/admin action endpoints). */
export function startOfferForAssignedCaptain(params: {
  orderId: string;
  captainId: string;
  captainName: string;
  triggeredBy?: string;
  deps: OrderOfferDeps;
}): { offered: boolean; timeoutSec: number; expiresAt: string } {
  ensureOrderOfferSchema();
  const timeoutSec = getOrderOfferTimeoutSec();
  const expiresAt = new Date(Date.now() + timeoutSec * 1000).toISOString();
  const upd = db
    .prepare(
      `UPDATE orders SET captain_offer_status = 'offered', captain_offer_expires_at = ?
       WHERE id = ? AND captain_id = ? AND status NOT IN ('delivered', 'cancelled')`
    )
    .run(expiresAt, params.orderId, params.captainId);
  if (upd.changes === 0) return { offered: false, timeoutSec, expiresAt };
  recordOrderDispatchAttempt({
    orderId: params.orderId,
    captainId: params.captainId,
    captainName: params.captainName,
    status: 'offered',
    reason: `عرض الطلب على الكابتن بمهلة موافقة ${timeoutSec} ثانية`,
    triggeredBy: params.triggeredBy || 'auto_dispatch',
  });
  const order = getOrder(params.orderId);
  params.deps.notifyCaptainOffer({
    orderId: params.orderId,
    orderNumber: String(order?.order_number || params.orderId),
    captainId: params.captainId,
    captainName: params.captainName,
    merchantName: String(order?.merchant_name || 'المتجر'),
    timeoutSec,
  });
  scheduleOfferExpiry(params.orderId, timeoutSec, params.deps);
  return { offered: true, timeoutSec, expiresAt };
}

/** Mark a manually assigned order as accepted (admin chose the captain). */
export function markOrderOfferAccepted(orderId: string): void {
  ensureOrderOfferSchema();
  clearOfferTimer(orderId);
  db.prepare(
    "UPDATE orders SET captain_offer_status = 'accepted', captain_offer_expires_at = NULL WHERE id = ?"
  ).run(orderId);
}

function rotateOrderOffer(params: {
  orderId: string;
  lastCaptainId: string;
  lastCaptainName: string;
  outcome: 'rejected' | 'timeout';
  deps: OrderOfferDeps;
}): { rotatedTo: string | null; urgentAdminAlert: boolean } {
  const order = getOrder(params.orderId);
  if (!order) return { rotatedTo: null, urgentAdminAlert: false };
  const orderNumber = String(order.order_number || params.orderId);

  recordOrderDispatchAttempt({
    orderId: params.orderId,
    captainId: params.lastCaptainId,
    captainName: params.lastCaptainName,
    status: params.outcome,
    reason:
      params.outcome === 'rejected'
        ? 'الكابتن رفض الطلب، بيتحول لكابتن غيره'
        : 'مهلة موافقة الكابتن خلصت من غير رد، بيتحول لكابتن غيره',
    triggeredBy: 'order_offer_rotation',
  });

  const merchantRow = db
    .prepare('SELECT lat, lng FROM merchants WHERE id = ?')
    .get(order.merchant_id) as { lat?: number | null; lng?: number | null } | undefined;
  const dispatch = runSmartDispatch({
    service_type: order.merchant_type === 'pharmacy' ? 'pharmacy' : 'stores',
    pickup_lat: Number(merchantRow?.lat || order.customer_lat || 31.1583),
    pickup_lng: Number(merchantRow?.lng || order.customer_lng || 31.9369),
    prefer_nearest: true,
    // No zone restriction: any available, financially eligible captain
    // takes the order whatever the delivery zone is.
    exclude_captain_ids: getOrderOfferExcludedCaptainIds(params.orderId),
    allowed_captain_ids: params.deps.getAllowedCaptainIds?.(params.orderId),
  });

  if (dispatch.winner) {
    const offer = offerOrderToCaptain({
      orderId: params.orderId,
      captainId: dispatch.winner.captain_id,
      captainName: dispatch.winner.full_name,
      triggeredBy: 'order_offer_rotation',
      deps: params.deps,
    });
    if (offer.offered) return { rotatedTo: dispatch.winner.captain_id, urgentAdminAlert: false };
  }

  // Nobody else can take it — e.g. he was the only captain and he
  // refused. Urgent admin alert + push, needs immediate intervention.
  const outcomeAr = params.outcome === 'rejected' ? 'رفض الطلب' : 'ما وافقش على الطلب في المهلة';
  createOrUpdateAdminAlert(
    {
      alertType: 'order_offer_no_other_captain',
      severity: 'urgent',
      targetRole: 'operations_manager',
      entityType: 'order',
      entityId: params.orderId,
      orderId: params.orderId,
      titleAr: `🚨 طلب #${orderNumber} من غير كابتن — محتاج تدخل عاجل`,
      bodyAr: `مفيش كابتن تاني متاح ومؤهل غير ${params.lastCaptainName} وهو ${outcomeAr}. الطلب جاهز ولسه من غير كابتن، محتاج تدخل عاجل من الإدارة.`,
      dedupeKey: `order_offer_no_other_captain:${params.orderId}`,
      metadata: {
        last_captain_id: params.lastCaptainId,
        last_captain_name: params.lastCaptainName,
        outcome: params.outcome,
        dispatch_excluded: dispatch.excluded,
      },
    },
    params.deps.broadcast
      ? { broadcastAdminEvent: (payload) => params.deps.broadcast?.(['admins', 'admin:all'], payload as Record<string, unknown>) }
      : undefined
  );
  params.deps.broadcast?.(['admins', 'admin:all'], {
    type: 'order:offer_no_other_captain',
    order_id: params.orderId,
    order_number: orderNumber,
    last_captain_id: params.lastCaptainId,
    last_captain_name: params.lastCaptainName,
    outcome: params.outcome,
  });
  return { rotatedTo: null, urgentAdminAlert: true };
}

/** Captain accepts or rejects his offered order. */
export function respondToOrderOffer(params: {
  orderId: string;
  captainId: string;
  action: 'accept' | 'reject';
  deps: OrderOfferDeps;
}): { ok: boolean; error?: string; rotatedTo?: string | null; urgentAdminAlert?: boolean } {
  ensureOrderOfferSchema();
  const order = getOrder(params.orderId);
  if (!order) return { ok: false, error: 'الطلب غير موجود' };
  if (String(order.captain_id || '') !== params.captainId) {
    return { ok: false, error: 'الطلب مش معروض عليك دلوقتي' };
  }
  if (String(order.captain_offer_status || '') !== 'offered') {
    return { ok: false, error: 'الطلب ده مش في مرحلة العرض' };
  }

  if (params.action === 'accept') {
    clearOfferTimer(params.orderId);
    db.prepare(
      "UPDATE orders SET captain_offer_status = 'accepted', captain_offer_expires_at = NULL WHERE id = ? AND captain_id = ?"
    ).run(params.orderId, params.captainId);
    recordOrderDispatchAttempt({
      orderId: params.orderId,
      captainId: params.captainId,
      captainName: String(order.captain_name || ''),
      status: 'accepted',
      reason: 'الكابتن وافق على الطلب',
      triggeredBy: 'captain_response',
    });
    params.deps.broadcast?.(['admins', 'admin:all', `captain:${params.captainId}`], {
      type: 'order:offer_accepted',
      order_id: params.orderId,
      order_number: String(order.order_number || ''),
      captain_id: params.captainId,
    });
    return { ok: true };
  }

  // Reject: release the order, then rotate to the next captain.
  clearOfferTimer(params.orderId);
  const captainName = String(order.captain_name || '');
  db.prepare(
    `UPDATE orders SET captain_id = NULL, captain_name = NULL,
       captain_offer_status = NULL, captain_offer_expires_at = NULL
     WHERE id = ? AND captain_id = ?`
  ).run(params.orderId, params.captainId);
  const rotated = rotateOrderOffer({
    orderId: params.orderId,
    lastCaptainId: params.captainId,
    lastCaptainName: captainName,
    outcome: 'rejected',
    deps: params.deps,
  });
  return { ok: true, rotatedTo: rotated.rotatedTo, urgentAdminAlert: rotated.urgentAdminAlert };
}

/** Offer deadline passed with no answer: rotate like a rejection. */
export function expireOrderOffer(
  orderId: string,
  deps: OrderOfferDeps
): { expired: boolean; rotatedTo?: string | null; urgentAdminAlert?: boolean } {
  ensureOrderOfferSchema();
  const order = getOrder(orderId);
  if (!order || String(order.captain_offer_status || '') !== 'offered' || !order.captain_id) {
    return { expired: false };
  }
  const expiresMs = Date.parse(String(order.captain_offer_expires_at || ''));
  if (Number.isFinite(expiresMs) && expiresMs > Date.now()) return { expired: false };

  const captainId = String(order.captain_id);
  const captainName = String(order.captain_name || '');
  clearOfferTimer(orderId);
  db.prepare(
    `UPDATE orders SET captain_id = NULL, captain_name = NULL,
       captain_offer_status = NULL, captain_offer_expires_at = NULL
     WHERE id = ? AND captain_id = ? AND captain_offer_status = 'offered'`
  ).run(orderId, captainId);
  const rotated = rotateOrderOffer({
    orderId,
    lastCaptainId: captainId,
    lastCaptainName: captainName,
    outcome: 'timeout',
    deps,
  });
  return { expired: true, rotatedTo: rotated.rotatedTo, urgentAdminAlert: rotated.urgentAdminAlert };
}

/** Sweep expired offers (covers server restarts losing timers). */
export function sweepExpiredOrderOffers(deps: OrderOfferDeps): number {
  ensureOrderOfferSchema();
  const rows = db
    .prepare(
      `SELECT id FROM orders
       WHERE captain_offer_status = 'offered'
         AND captain_offer_expires_at IS NOT NULL
         AND captain_offer_expires_at <= ?
         AND status NOT IN ('delivered', 'cancelled')`
    )
    .all(new Date().toISOString()) as Array<{ id: string }>;
  let count = 0;
  for (const row of rows) {
    if (expireOrderOffer(String(row.id), deps).expired) count += 1;
  }
  return count;
}

let sweepTimer: ReturnType<typeof setInterval> | null = null;

export function startOrderOfferSweep(deps: OrderOfferDeps): void {
  ensureOrderOfferSchema();
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    try {
      sweepExpiredOrderOffers(deps);
    } catch (err) {
      console.warn('[OrderOffer] sweep failed:', err instanceof Error ? err.message : err);
    }
  }, 5_000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
}
