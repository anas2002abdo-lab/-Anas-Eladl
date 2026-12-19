import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import * as XLSX from 'xlsx';
import { db, recordAuditLog, uid } from './db.ts';
import {
  ADMIN_DELEGATABLE_SERVICES,
  ADMIN_RBAC_ROLE_DEFINITIONS,
  ADMIN_SERVICE_GROUPS,
  ALL_ADMIN_ROLES,
  CANONICAL_ADMIN_ROLES,
  DEFAULT_SERVICES_BY_ROLE,
  canAssignOrReassignOrders,
  extractDelegatedServices,
  hasAuthPermission,
  AI_OFFICE_ROLES,
  isAiOfficeOperator,
  isAdminAuth,
  optionalAuth,
  requireAuth,
  requirePermission,
  requireRole,
  validateAuthConfiguration,
  type AuthContext,
} from './auth.ts';
import {
  createAndSendNotification,
  enqueueSystemPushNotification,
  pruneNotificationsToLimit,
  sendPushToTokens,
  sendPushToTopic,
} from './pushService.ts';
import {
  extractIdempotencyKey,
  readIdempotentReplay,
  saveIdempotentResponse,
} from './idempotency.ts';
import { listAllServicesOrdered } from './serviceControl.ts';

export type AlertSeverity = 'normal' | 'important' | 'urgent';
export type AlertStatus = 'open' | 'acknowledged' | 'escalated' | 'resolved';

export interface AdminOpsDeps {
  broadcastAdminEvent: (payload: Record<string, unknown>) => void;
  broadcastOrderChat: (orderId: string, payload: Record<string, unknown>) => void;
  ensureOrderChatStarter: (orderId: string, captainName: string) => void;
  getOrderStoreSections: (orderId: string) => Array<any>;
  getOrderDedicatedCaptainRestriction: (params: { orderId?: string }) => {
    restricted: boolean;
    allowedCaptainIds: string[];
  };
  isCaptainCompatibleWithService: (
    captain: Record<string, unknown>,
    serviceType: string
  ) => { compatible: boolean; reason?: string };
  mapOrderRowWithSections: (
    row: Record<string, unknown>,
    sections: Array<any>,
    auth?: AuthContext | null
  ) => Record<string, unknown>;
}

let alertMonitorTimer: ReturnType<typeof setInterval> | null = null;
let sweepInFlight = false;
let lastSweepAtMs = 0;

export function initAdminOpsSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_alert_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 1,
      unassigned_alert_min INTEGER NOT NULL DEFAULT 5,
      unassigned_urgent_min INTEGER NOT NULL DEFAULT 10,
      max_assign_attempts_urgent INTEGER NOT NULL DEFAULT 3,
      merchant_accept_delay_min INTEGER NOT NULL DEFAULT 5,
      merchant_prep_delay_min INTEGER NOT NULL DEFAULT 15,
      captain_stalled_min INTEGER NOT NULL DEFAULT 7,
      delivery_delay_min INTEGER NOT NULL DEFAULT 35,
      escalation_interval_min INTEGER NOT NULL DEFAULT 5,
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    INSERT OR IGNORE INTO admin_alert_settings (
      id, enabled, unassigned_alert_min, unassigned_urgent_min, max_assign_attempts_urgent,
      merchant_accept_delay_min, merchant_prep_delay_min, captain_stalled_min,
      delivery_delay_min, escalation_interval_min
    ) VALUES (1, 1, 5, 10, 3, 5, 15, 7, 35, 5);

    CREATE TABLE IF NOT EXISTS admin_alerts (
      id TEXT PRIMARY KEY,
      alert_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'important',
      target_role TEXT NOT NULL DEFAULT 'operations_manager',
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      order_id TEXT,
      title_ar TEXT NOT NULL,
      body_ar TEXT NOT NULL,
      dedupe_key TEXT UNIQUE NOT NULL,
      occurred_at TEXT NOT NULL,
      first_notified_at TEXT,
      last_notified_at TEXT,
      escalation_level INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      assigned_admin_id TEXT,
      assigned_admin_name TEXT,
      action_taken TEXT,
      resolved_by_id TEXT,
      resolved_by_name TEXT,
      resolved_at TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_admin_alerts_status_role ON admin_alerts(status, target_role, severity);
    CREATE INDEX IF NOT EXISTS idx_admin_alerts_order ON admin_alerts(order_id, status);

    CREATE TABLE IF NOT EXISTS order_dispatch_attempts (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      captain_id TEXT,
      captain_name TEXT,
      attempt_number INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'offered',
      reason TEXT,
      triggered_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      responded_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dispatch_attempts_order ON order_dispatch_attempts(order_id, created_at);

    CREATE TABLE IF NOT EXISTS admin_tasks (
      id TEXT PRIMARY KEY,
      title_ar TEXT NOT NULL,
      description_ar TEXT NOT NULL,
      task_type TEXT NOT NULL DEFAULT 'general',
      priority TEXT NOT NULL DEFAULT 'important',
      status TEXT NOT NULL DEFAULT 'new',
      assigned_to_id TEXT NOT NULL,
      assigned_to_name TEXT NOT NULL,
      assigned_to_role TEXT NOT NULL,
      assigned_by_id TEXT NOT NULL,
      assigned_by_name TEXT NOT NULL,
      related_order_id TEXT,
      related_alert_id TEXT,
      due_at TEXT,
      accepted_at TEXT,
      completed_at TEXT,
      staff_notes TEXT,
      dedupe_key TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_admin_tasks_assignee_status ON admin_tasks(assigned_to_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_admin_tasks_status_due ON admin_tasks(status, due_at);

    CREATE TABLE IF NOT EXISTS admin_task_events (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      actor_id TEXT,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      old_status TEXT,
      new_status TEXT,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_admin_task_events_task ON admin_task_events(task_id, created_at);
  `);
}

function parseSqlDateMs(raw: unknown): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const iso = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export interface AlertSettingsRecord {
  enabled: boolean;
  unassigned_alert_min: number;
  unassigned_urgent_min: number;
  max_assign_attempts_urgent: number;
  merchant_accept_delay_min: number;
  merchant_prep_delay_min: number;
  captain_stalled_min: number;
  delivery_delay_min: number;
  escalation_interval_min: number;
  updated_by: string | null;
  updated_at: string;
}

export function getAdminAlertSettings(): AlertSettingsRecord {
  const row = db.prepare('SELECT * FROM admin_alert_settings WHERE id = 1').get() as
    | Record<string, unknown>
    | undefined;
  return {
    enabled: row ? Number(row.enabled ?? 1) === 1 : true,
    unassigned_alert_min: Number(row?.unassigned_alert_min ?? 5),
    unassigned_urgent_min: Number(row?.unassigned_urgent_min ?? 10),
    max_assign_attempts_urgent: Number(row?.max_assign_attempts_urgent ?? 3),
    merchant_accept_delay_min: Number(row?.merchant_accept_delay_min ?? 5),
    merchant_prep_delay_min: Number(row?.merchant_prep_delay_min ?? 15),
    captain_stalled_min: Number(row?.captain_stalled_min ?? 7),
    delivery_delay_min: Number(row?.delivery_delay_min ?? 35),
    escalation_interval_min: Number(row?.escalation_interval_min ?? 5),
    updated_by: row?.updated_by ? String(row.updated_by) : null,
    updated_at: row?.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

export function recordOrderDispatchAttempt(params: {
  orderId: string;
  captainId?: string | null;
  captainName?: string | null;
  status?: 'offered' | 'accepted' | 'rejected' | 'timeout' | 'reassigned' | 'cancelled' | 'assigned' | 'no_captain';
  reason?: string | null;
  triggeredBy?: string;
}): string {
  const countRow = db
    .prepare('SELECT COUNT(*) as c FROM order_dispatch_attempts WHERE order_id = ?')
    .get(params.orderId) as { c: number };
  const attemptNumber = Number(countRow?.c || 0) + 1;
  const id = uid('att');
  db.prepare(`
    INSERT INTO order_dispatch_attempts (
      id, order_id, captain_id, captain_name, attempt_number, status, reason, triggered_by, responded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? IN ('accepted','rejected','timeout','reassigned') THEN datetime('now') ELSE NULL END)
  `).run(
    id,
    params.orderId,
    params.captainId || null,
    params.captainName || null,
    attemptNumber,
    params.status || 'offered',
    params.reason || null,
    params.triggeredBy || 'system',
    params.status || 'offered'
  );
  return id;
}

function getAdminTokensForRoles(targetRoles: string[]): string[] {
  const roleList = Array.from(new Set([...targetRoles, 'super_admin']));
  const placeholders = roleList.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT DISTINCT t.fcm_token
       FROM push_device_tokens t
       LEFT JOIN admin_users a ON a.id = t.user_id
       WHERE t.is_active = 1
         AND t.user_role = 'admin'
         AND (
           a.id IS NULL
           OR (a.is_active = 1 AND a.role_code IN (${placeholders}))
         )`
    )
    .all(...roleList) as Array<{ fcm_token: string }>;
  return rows.map((r) => r.fcm_token);
}


const FINISHED_ORDER_STATUSES = ['delivered', 'cancelled', 'refunded', 'completed', 'rejected', 'closed'];

// A problem is announced exactly once, when it first appears. Orders stuck
// for more than a day are stale/test leftovers: they must never (re)alert,
// and any open alerts for them are auto-resolved by the sweep.
const STALE_ORDER_ALERT_MAX_AGE_MIN = 24 * 60;

function isOrderStaleForAlerts(orderId: string | null | undefined, nowMs: number = Date.now()): boolean {
  if (!orderId) return false;
  try {
    const row = db.prepare('SELECT created_at FROM orders WHERE id = ? LIMIT 1').get(orderId) as
      | { created_at?: string }
      | undefined;
    const createdMs = parseSqlDateMs(row?.created_at);
    return createdMs !== null && nowMs - createdMs > STALE_ORDER_ALERT_MAX_AGE_MIN * 60000;
  } catch {
    return false;
  }
}

function isOrderFinished(orderId: string | null | undefined): boolean {
  if (!orderId) return false;
  try {
    const row = db.prepare('SELECT status FROM orders WHERE id = ? LIMIT 1').get(orderId) as
      | { status?: string }
      | undefined;
    return Boolean(row && FINISHED_ORDER_STATUSES.includes(String(row.status || '').toLowerCase()));
  } catch {
    return false;
  }
}

function isAlertProblemResolved(params: {
  entityType: string;
  entityId: string;
  orderId?: string | null;
  nowMs?: number;
}): boolean {
  if (isOrderFinished(params.orderId)) return true;
  if (isOrderStaleForAlerts(params.orderId, params.nowMs)) return true;
  try {
    if (params.entityType === 'orders')
      return isOrderFinished(params.entityId) || isOrderStaleForAlerts(params.entityId, params.nowMs);
    if (params.entityType === 'complaints') {
      const row = db.prepare('SELECT status FROM complaints WHERE id = ? LIMIT 1').get(params.entityId) as
        | { status?: string }
        | undefined;
      return Boolean(row && ['resolved', 'closed', 'cancelled'].includes(String(row.status || '').toLowerCase()));
    }
    if (params.entityType === 'settlements') {
      const row = db.prepare('SELECT status FROM settlements WHERE id = ? LIMIT 1').get(params.entityId) as
        | { status?: string }
        | undefined;
      return Boolean(row && String(row.status || '').toLowerCase() !== 'requested');
    }
    if (params.entityType === 'admin_tasks') {
      const row = db.prepare('SELECT status FROM admin_tasks WHERE id = ? LIMIT 1').get(params.entityId) as
        | { status?: string }
        | undefined;
      return Boolean(
        row && ['done', 'completed', 'cancelled', 'closed'].includes(String(row.status || '').toLowerCase())
      );
    }
  } catch {
    return false;
  }
  return false;
}

function dispatchAdminAlertPushAndWs(
  alertRow: Record<string, unknown>,
  deps?: Pick<AdminOpsDeps, 'broadcastAdminEvent'>
): void {
  const targetRole = String(alertRow.target_role || 'operations_manager');
  const tokens = getAdminTokensForRoles([targetRole]);
  const orderId = alertRow.order_id ? String(alertRow.order_id) : null;
  // Never push a problem alert for a delivered/cancelled/finished order,
  // nor for a stale order stuck for more than a day.
  if (isOrderFinished(orderId) || isOrderStaleForAlerts(orderId)) return;
  const severity = String(alertRow.severity || 'important');
  const titleAr = String(alertRow.title_ar || 'تنبيه إداري – اطلبها');
  const bodyAr = String(alertRow.body_ar || '');
  const deepLink = orderId ? `order:${orderId}` : 'alerts';

  // Persist into notifications inbox so delayed-order and operational alerts also appear in Admin Inbox
  try {
    db.prepare(
      `INSERT INTO notifications (id, target_app, target_zone, recipient_id, category, title_ar, body_ar, deep_link, fcm_topic, audience_count, is_read, sent_by)
       VALUES (?, 'admin', 'all', NULL, 'alert', ?, ?, ?, ?, ?, 0, 'نظام المراقبة الذكي')`
    ).run(
      uid('ntf'),
      titleAr,
      bodyAr,
      deepLink,
      `otlobha_admin_role_${targetRole}`,
      Math.max(tokens.length, 1)
    );
    pruneNotificationsToLimit();
  } catch (err) {
    console.warn('[AdminAlerts] Failed to persist inbox notification:', err instanceof Error ? err.message : err);
  }

  const pushPayload = {
    title: titleAr,
    body: bodyAr,
    channelId: (severity === 'urgent' ? 'otlobha_dispatch_channel' : 'otlobha_admin_alerts_v2_channel') as
      | 'otlobha_dispatch_channel'
      | 'otlobha_admin_alerts_v2_channel',
    category: 'alert',
    deepLink,
    notificationId: String(alertRow.id),
    orderId,
    targetApp: 'admin',
    extraData: {
      alert_id: String(alertRow.id),
      alert_type: String(alertRow.alert_type || ''),
      severity,
      target_role: targetRole,
      escalation_level: String(alertRow.escalation_level ?? 0),
    },
  };

  if (tokens.length > 0) {
    void sendPushToTokens(tokens, pushPayload).catch(() => undefined);
  }
  const roleTopics = Array.from(
    new Set([
      `otlobha_admin_role_${targetRole}`,
      'otlobha_admin_role_super_admin',
      ...(severity === 'urgent' || Boolean(orderId) ? ['otlobha_admin_all'] : []),
    ])
  );
  for (const topic of roleTopics) {
    void sendPushToTopic(topic, pushPayload).catch(() => undefined);
  }

  deps?.broadcastAdminEvent({
    type: 'admin:alert',
    target_role: targetRole,
    alert: alertRow,
  });
}

export function createOrUpdateAdminAlert(
  params: {
    alertType: string;
    severity: AlertSeverity;
    targetRole: 'operations_manager' | 'customer_support' | 'finance_manager' | 'super_admin';
    entityType: string;
    entityId: string;
    orderId?: string | null;
    titleAr: string;
    bodyAr: string;
    dedupeKey: string;
    occurredAt?: string;
    escalationIntervalMin?: number;
    metadata?: Record<string, unknown>;
    nowMs?: number;
  },
  deps?: Pick<AdminOpsDeps, 'broadcastAdminEvent'>
): { created: boolean; escalated: boolean; alert: Record<string, unknown> } {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const occurredAt = params.occurredAt || nowIso;
  const existing = db
    .prepare('SELECT * FROM admin_alerts WHERE dedupe_key = ? LIMIT 1')
    .get(params.dedupeKey) as Record<string, unknown> | undefined;

  // Problem solved / order delivered or cancelled: no new alert and no escalation.
  if (isAlertProblemResolved({ ...params, nowMs })) {
    if (existing && String(existing.status) !== 'resolved') {
      autoResolveAdminAlerts(
        { orderId: params.orderId || undefined, entityType: params.entityType, entityId: params.entityId },
        deps
      );
      const resolved = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(String(existing.id)) as Record<
        string,
        unknown
      >;
      return { created: false, escalated: false, alert: resolved };
    }
    return {
      created: false,
      escalated: false,
      alert: existing || { id: '', status: 'resolved', dedupe_key: params.dedupeKey },
    };
  }

  if (!existing) {
    const id = uid('alt');
    db.prepare(`
      INSERT INTO admin_alerts (
        id, alert_type, severity, target_role, entity_type, entity_id, order_id,
        title_ar, body_ar, dedupe_key, occurred_at, first_notified_at, last_notified_at,
        escalation_level, status, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?, ?, ?)
    `).run(
      id,
      params.alertType,
      params.severity,
      params.targetRole,
      params.entityType,
      params.entityId,
      params.orderId || null,
      params.titleAr,
      params.bodyAr,
      params.dedupeKey,
      occurredAt,
      nowIso,
      nowIso,
      JSON.stringify(params.metadata || {}),
      nowIso,
      nowIso
    );
    const saved = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown>;
    dispatchAdminAlertPushAndWs(saved, deps);
    return { created: true, escalated: false, alert: saved };
  }

  // The problem was solved before and has now come back: that is a new
  // problem, so reopen the alert and announce it once again.
  if (String(existing.status) === 'resolved') {
    db.prepare(`
      UPDATE admin_alerts
      SET severity = ?,
          target_role = ?,
          title_ar = ?,
          body_ar = ?,
          occurred_at = ?,
          first_notified_at = ?,
          last_notified_at = ?,
          escalation_level = 0,
          status = 'open',
          action_taken = NULL,
          resolved_by_id = NULL,
          resolved_by_name = NULL,
          resolved_at = NULL,
          metadata_json = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      params.severity,
      params.targetRole,
      params.titleAr,
      params.bodyAr,
      occurredAt,
      nowIso,
      nowIso,
      JSON.stringify(params.metadata || {}),
      nowIso,
      String(existing.id)
    );
    const reopened = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(String(existing.id)) as Record<
      string,
      unknown
    >;
    dispatchAdminAlertPushAndWs(reopened, deps);
    return { created: true, escalated: false, alert: reopened };
  }

  // Same still-open problem: announced once already. Refresh the alert
  // silently (latest wording/metadata for the dashboard) and never push
  // or escalate it again, however long it stays unresolved.
  db.prepare(`
    UPDATE admin_alerts
    SET title_ar = ?,
        body_ar = ?,
        metadata_json = ?,
        updated_at = ?
    WHERE id = ?
  `).run(params.titleAr, params.bodyAr, JSON.stringify(params.metadata || {}), nowIso, String(existing.id));
  const refreshed = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(String(existing.id)) as Record<
    string,
    unknown
  >;
  return { created: false, escalated: false, alert: refreshed };
}

export function autoResolveAdminAlerts(
  params: {
    orderId?: string;
    entityType?: string;
    entityId?: string;
    alertTypes?: string[];
    actionTaken?: string;
    resolvedById?: string;
    resolvedByName?: string;
  },
  deps?: Pick<AdminOpsDeps, 'broadcastAdminEvent'>
): number {
  const nowIso = new Date().toISOString();
  const clauses: string[] = ["status != 'resolved'"];
  const args: unknown[] = [];

  if (params.orderId) {
    clauses.push('order_id = ?');
    args.push(params.orderId);
  }
  if (params.entityType && params.entityId) {
    clauses.push('(entity_type = ? AND entity_id = ?)');
    args.push(params.entityType, params.entityId);
  }
  if (params.alertTypes && params.alertTypes.length > 0) {
    clauses.push(`alert_type IN (${params.alertTypes.map(() => '?').join(', ')})`);
    args.push(...params.alertTypes);
  }

  const rows = db
    .prepare(`SELECT id FROM admin_alerts WHERE ${clauses.join(' AND ')}`)
    .all(...args) as Array<{ id: string }>;

  // Clear this order's alert notifications from the admin inbox even if the
  // alert rows were already resolved, so stale alerts stop resurfacing.
  if (params.orderId) {
    try {
      db.prepare(
        "UPDATE notifications SET is_read = 1 WHERE deep_link = ? AND category = 'alert' AND is_read = 0"
      ).run(`order:${params.orderId}`);
    } catch {
      // inbox cleanup is best-effort
    }
  }
  if (rows.length === 0) return 0;

  db.prepare(`
    UPDATE admin_alerts
    SET status = 'resolved',
        action_taken = COALESCE(action_taken, ?),
        resolved_by_id = COALESCE(resolved_by_id, ?),
        resolved_by_name = COALESCE(resolved_by_name, ?),
        resolved_at = COALESCE(resolved_at, ?),
        updated_at = ?
    WHERE ${clauses.join(' AND ')}
  `).run(
    params.actionTaken || 'تم حل المشكلة تلقائيًا وإيقاف التصعيد',
    params.resolvedById || null,
    params.resolvedByName || 'النظام (إغلاق تلقائي)',
    nowIso,
    nowIso,
    ...args
  );

  for (const r of rows) {
    const resolved = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(r.id) as Record<string, unknown>;
    deps?.broadcastAdminEvent({ type: 'admin:alert_resolved', alert: resolved });
  }
  return rows.length;
}

export function reportTechnicalOpsAlert(
  params: { key: string; titleAr: string; bodyAr: string; metadata?: Record<string, unknown> },
  deps?: Pick<AdminOpsDeps, 'broadcastAdminEvent'>
): void {
  const settings = getAdminAlertSettings();
  if (!settings.enabled) return;
  createOrUpdateAdminAlert(
    {
      alertType: 'technical_fault',
      severity: 'urgent',
      targetRole: 'super_admin',
      entityType: 'system',
      entityId: params.key,
      titleAr: params.titleAr,
      bodyAr: params.bodyAr,
      dedupeKey: `tech:${params.key}:${new Date().toISOString().slice(0, 13)}`,
      escalationIntervalMin: settings.escalation_interval_min,
      metadata: params.metadata,
    },
    deps
  );
}

export function runAdminOpsAlertSweep(
  options?: { nowMs?: number },
  deps?: Pick<AdminOpsDeps, 'broadcastAdminEvent'>
): {
  created: number;
  escalated: number;
  auto_resolved: number;
} {
  const settings = getAdminAlertSettings();
  if (!settings.enabled) {
    return { created: 0, escalated: 0, auto_resolved: 0 };
  }

  const nowMs = options?.nowMs ?? Date.now();
  let created = 0;
  let escalated = 0;
  let autoResolved = 0;

  // 1. Auto-resolve order alerts for completed or cancelled orders
  const finishedOrders = db
    .prepare(
      `SELECT DISTINCT a.order_id
       FROM admin_alerts a
       JOIN orders o ON o.id = a.order_id
       WHERE a.status != 'resolved' AND o.status IN ('delivered', 'cancelled', 'refunded', 'completed', 'rejected', 'closed')`
    )
    .all() as Array<{ order_id: string }>;
  for (const row of finishedOrders) {
    autoResolved += autoResolveAdminAlerts(
      { orderId: row.order_id, actionTaken: 'اكتمل الطلب أو تم إلغاؤه' },
      deps
    );
  }

  // 1b. Auto-resolve alerts whose problem is already solved.
  const solvedAlerts = db
    .prepare(
      `SELECT a.entity_type, a.entity_id
       FROM admin_alerts a
       WHERE a.status != 'resolved'
         AND (
           (a.entity_type = 'complaints' AND EXISTS (
             SELECT 1 FROM complaints c WHERE c.id = a.entity_id AND c.status IN ('resolved', 'closed', 'cancelled')))
           OR (a.entity_type = 'settlements' AND EXISTS (
             SELECT 1 FROM settlements st WHERE st.id = a.entity_id AND st.status != 'requested'))
           OR (a.entity_type = 'admin_tasks' AND EXISTS (
             SELECT 1 FROM admin_tasks t WHERE t.id = a.entity_id AND t.status IN ('done', 'completed', 'cancelled', 'closed')))
         )`
    )
    .all() as Array<{ entity_type: string; entity_id: string }>;
  for (const row of solvedAlerts) {
    autoResolved += autoResolveAdminAlerts(
      { entityType: row.entity_type, entityId: row.entity_id, actionTaken: 'تم حل المشكلة' },
      deps
    );
  }

  // 2. Monitor active orders (unassigned 5m, unassigned urgent 10m + >=3 attempts, merchant delay, captain stall, delivery delay)
  const activeOrders = db
    .prepare(
      `SELECT o.*, c.location_updated_at as captain_location_updated_at
       FROM orders o
       LEFT JOIN captains c ON c.id = o.captain_id
       WHERE o.status NOT IN ('delivered', 'cancelled', 'refunded', 'completed', 'rejected', 'closed')`
    )
    .all() as Array<Record<string, unknown>>;

  for (const order of activeOrders) {
    const orderId = String(order.id);
    const orderNum = String(order.order_number || orderId);
    const status = String(order.status || '');
    const createdMs = parseSqlDateMs(order.created_at) ?? nowMs;
    const preparingMs = parseSqlDateMs(order.preparing_at);
    const readyMs = parseSqlDateMs(order.ready_at);
    const assignedMs = parseSqlDateMs(order.captain_assigned_at);
    const pickedMs = parseSqlDateMs(order.captain_picked_up_at ?? order.picked_up_at);
    const waitingMin = Math.max(0, Math.floor((nowMs - createdMs) / 60000));
    const prepStageMin = Math.max(0, Math.floor((nowMs - (preparingMs ?? createdMs)) / 60000));

    // Stale order stuck for more than a day (old/test leftover): close its
    // alerts and inbox notifications, and never alert about it again. The
    // order itself is left untouched.
    if (waitingMin > STALE_ORDER_ALERT_MAX_AGE_MIN) {
      autoResolved += autoResolveAdminAlerts(
        { orderId, actionTaken: 'طلب قديم عالق منذ أكثر من يوم؛ أُوقف التصعيد عنه' },
        deps
      );
      continue;
    }

    const attemptsCount = (
      db.prepare('SELECT COUNT(*) as c FROM order_dispatch_attempts WHERE order_id = ?').get(orderId) as { c: number }
    ).c;

    if (!order.captain_id) {
      // Unassigned 10+ minutes AND >= 3 attempts => URGENT
      if (waitingMin >= settings.unassigned_urgent_min && attemptsCount >= settings.max_assign_attempts_urgent) {
        const res = createOrUpdateAdminAlert(
          {
            alertType: 'order_unassigned_urgent',
            severity: 'urgent',
            targetRole: 'operations_manager',
            entityType: 'orders',
            entityId: orderId,
            orderId,
            titleAr: `تنبيه عاجل: تعذر إسناد الطلب #${orderNum}`,
            bodyAr: `مرّت ${waitingMin} دقيقة وتمت ${attemptsCount} محاولات إسناد للطلب #${orderNum} (${String(order.merchant_name || '')}) دون استجابة.`,
            dedupeKey: `order_unassigned_urgent:${orderId}`,
            occurredAt: String(order.created_at || new Date(nowMs).toISOString()),
            escalationIntervalMin: settings.escalation_interval_min,
            metadata: { waiting_min: waitingMin, attempts_count: attemptsCount, status },
            nowMs,
          },
          deps
        );
        if (res.created) created++;
        if (res.escalated) escalated++;
      } else if (waitingMin >= settings.unassigned_alert_min) {
        const res = createOrUpdateAdminAlert(
          {
            alertType: 'order_unassigned_5m',
            severity: 'important',
            targetRole: 'operations_manager',
            entityType: 'orders',
            entityId: orderId,
            orderId,
            titleAr: `طلب بدون كابتن منذ ${waitingMin} دقيقة #${orderNum}`,
            bodyAr: `الطلب #${orderNum} (${String(order.merchant_name || '')}) لم يُسند لكابتن بعد مرور ${waitingMin} دقيقة.`,
            dedupeKey: `order_unassigned_5m:${orderId}`,
            occurredAt: String(order.created_at || new Date(nowMs).toISOString()),
            escalationIntervalMin: settings.escalation_interval_min,
            metadata: { waiting_min: waitingMin, attempts_count: attemptsCount, status },
            nowMs,
          },
          deps
        );
        if (res.created) created++;
        if (res.escalated) escalated++;
      }
    } else {
      // Captain assigned -> auto-resolve unassigned alerts
      autoResolved += autoResolveAdminAlerts(
        {
          orderId,
          alertTypes: ['order_unassigned_5m', 'order_unassigned_urgent'],
          actionTaken: `تم إسناد الطلب للكابتن ${String(order.captain_name || '')}`,
        },
        deps
      );
    }

    // Merchant acceptance / preparation delay
    if (
      (status === 'pending_merchant' || status === 'awaiting_quote') &&
      waitingMin >= settings.merchant_accept_delay_min
    ) {
      const res = createOrUpdateAdminAlert(
        {
          alertType: 'merchant_accept_delay',
          severity: 'important',
          targetRole: 'operations_manager',
          entityType: 'orders',
          entityId: orderId,
          orderId,
          titleAr: `تأخر المتجر في قبول الطلب #${orderNum}`,
          bodyAr: `متجر "${String(order.merchant_name || '')}" لم يقبل الطلب #${orderNum} منذ ${waitingMin} دقيقة.`,
          dedupeKey: `merchant_accept_delay:${orderId}`,
          occurredAt: String(order.created_at || new Date(nowMs).toISOString()),
          escalationIntervalMin: settings.escalation_interval_min,
          metadata: { waiting_min: waitingMin, merchant_id: order.merchant_id },
          nowMs,
        },
        deps
      );
      if (res.created) created++;
      if (res.escalated) escalated++;
    } else if (
      status === 'preparing' &&
      (prepStageMin >= settings.merchant_prep_delay_min || waitingMin >= settings.merchant_prep_delay_min)
    ) {
      const delayMins = Math.max(prepStageMin, waitingMin);
      const res = createOrUpdateAdminAlert(
        {
          alertType: 'merchant_prep_delay',
          severity: 'important',
          targetRole: 'operations_manager',
          entityType: 'orders',
          entityId: orderId,
          orderId,
          titleAr: `تأخر تجهيز الطلب #${orderNum}`,
          bodyAr: `متجر "${String(order.merchant_name || '')}" لا يزال يجهز الطلب #${orderNum} منذ ${delayMins} دقيقة.`,
          dedupeKey: `merchant_prep_delay:${orderId}`,
          occurredAt: String(order.preparing_at || order.created_at || new Date(nowMs).toISOString()),
          escalationIntervalMin: settings.escalation_interval_min,
          metadata: { waiting_min: delayMins, merchant_id: order.merchant_id },
          nowMs,
        },
        deps
      );
      if (res.created) created++;
      if (res.escalated) escalated++;
    }

    // Captain stalled after assignment / ready / pickup
    if (order.captain_id && (status === 'ready_for_pickup' || status === 'on_the_way' || status === 'pickup_store')) {
      const refMs =
        status === 'on_the_way'
          ? pickedMs ?? assignedMs ?? readyMs ?? createdMs
          : readyMs ?? assignedMs ?? createdMs;
      const stageWaitMin = Math.max(0, Math.floor((nowMs - refMs) / 60000));
      const locMs = parseSqlDateMs(order.captain_location_updated_at);
      const locStaleMin = locMs ? Math.floor((nowMs - locMs) / 60000) : stageWaitMin;
      const readyPickupDelayed = status === 'ready_for_pickup' && stageWaitMin >= settings.captain_stalled_min;
      const onWayDelayed =
        (status === 'on_the_way' || status === 'pickup_store') &&
        stageWaitMin >= settings.captain_stalled_min &&
        (locStaleMin >= settings.captain_stalled_min || stageWaitMin >= Math.max(15, settings.captain_stalled_min * 2));
      if (readyPickupDelayed || onWayDelayed) {
        const res = createOrUpdateAdminAlert(
          {
            alertType: 'captain_stalled',
            severity: stageWaitMin >= settings.captain_stalled_min * 2 ? 'urgent' : 'important',
            targetRole: 'operations_manager',
            entityType: 'orders',
            entityId: orderId,
            orderId,
            titleAr:
              status === 'ready_for_pickup'
                ? `تأخر الكابتن في استلام الطلب #${orderNum}`
                : `تأخر أو توقف الكابتن في الطلب #${orderNum}`,
            bodyAr:
              status === 'ready_for_pickup'
                ? `الطلب #${orderNum} جاهز منذ ${stageWaitMin} دقيقة ولم يستلمه الكابتن ${String(order.captain_name || '')} بعد.`
                : `الكابتن ${String(order.captain_name || '')} لا يزال في مرحلة التوصيل للطلب #${orderNum} منذ ${stageWaitMin} دقيقة.`,
            dedupeKey: `captain_stalled:${orderId}:${status}`,
            occurredAt: new Date(refMs).toISOString(),
            escalationIntervalMin: settings.escalation_interval_min,
            metadata: { stage_wait_min: stageWaitMin, captain_id: order.captain_id, status },
            nowMs,
          },
          deps
        );
        if (res.created) created++;
        if (res.escalated) escalated++;
      }
    }

    // Overall delivery delay
    if (waitingMin >= settings.delivery_delay_min) {
      const res = createOrUpdateAdminAlert(
        {
          alertType: 'delivery_delayed',
          severity: 'urgent',
          targetRole: 'operations_manager',
          entityType: 'orders',
          entityId: orderId,
          orderId,
          titleAr: `تأخر تسليم الطلب #${orderNum}`,
          bodyAr: `تجاوز الطلب #${orderNum} مدة التوصيل المحددة (${waitingMin} دقيقة) والحالة الحالية: ${status}.`,
          dedupeKey: `delivery_delayed:${orderId}`,
          occurredAt: String(order.created_at || new Date(nowMs).toISOString()),
          escalationIntervalMin: settings.escalation_interval_min,
          metadata: { waiting_min: waitingMin, status },
          nowMs,
        },
        deps
      );
      if (res.created) created++;
      if (res.escalated) escalated++;
    }
  }

  // 3. New open complaints -> Customer Support
  const openComplaints = db
    .prepare("SELECT * FROM complaints WHERE status IN ('open', 'escalated') ORDER BY created_at DESC LIMIT 50")
    .all() as Array<Record<string, unknown>>;
  for (const c of openComplaints) {
    const cid = String(c.id);
    const res = createOrUpdateAdminAlert(
      {
        alertType: 'complaint_new',
        severity: String(c.status) === 'escalated' ? 'urgent' : 'important',
        targetRole: 'customer_support',
        entityType: 'complaints',
        entityId: cid,
        titleAr: `شكوى جديدة #${String(c.ticket_number || cid)}`,
        bodyAr: `شكوى من ${String(c.complainant_name || 'عميل')} (${String(c.category || 'عام')}): ${String(c.description || '').slice(0, 110)}`,
        dedupeKey: `complaint:${cid}`,
        occurredAt: String(c.created_at || new Date(nowMs).toISOString()),
        escalationIntervalMin: settings.escalation_interval_min,
        metadata: { ticket_number: c.ticket_number, category: c.category },
        nowMs,
      },
      deps
    );
    if (res.created) created++;
    if (res.escalated) escalated++;
  }

  // 4. Pending settlements or financial anomalies -> Accountant
  const pendingSettlements = db
    .prepare("SELECT * FROM settlements WHERE status = 'requested' ORDER BY created_at DESC LIMIT 30")
    .all() as Array<Record<string, unknown>>;
  for (const st of pendingSettlements) {
    const sid = String(st.id);
    const res = createOrUpdateAdminAlert(
      {
        alertType: 'finance_settlement_pending',
        severity: 'important',
        targetRole: 'finance_manager',
        entityType: 'settlements',
        entityId: sid,
        titleAr: `طلب تسوية مالية قيد المراجعة`,
        bodyAr: `طلب صرف بقيمة ${Number(st.net_payout || 0)} ج.م للمستفيد ${String(st.beneficiary_name || '')}.`,
        dedupeKey: `settlement_req:${sid}`,
        occurredAt: String(st.created_at || new Date(nowMs).toISOString()),
        escalationIntervalMin: settings.escalation_interval_min,
        metadata: { net_payout: st.net_payout, beneficiary_type: st.beneficiary_type },
        nowMs,
      },
      deps
    );
    if (res.created) created++;
    if (res.escalated) escalated++;
  }

  // 7. Overdue operational tasks -> auto-mark delayed and notify assignee + Super Admin
  const overdueTasks = db
    .prepare(
      `SELECT * FROM admin_tasks
       WHERE status IN ('new', 'in_progress')
         AND due_at IS NOT NULL
         AND datetime(due_at) < datetime(?)`
    )
    .all(new Date(nowMs).toISOString()) as Array<Record<string, unknown>>;

  for (const task of overdueTasks) {
    const taskId = String(task.id);
    const prevStatus = String(task.status);
    db.prepare(
      `UPDATE admin_tasks SET status = 'delayed', updated_at = datetime('now') WHERE id = ? AND status IN ('new', 'in_progress')`
    ).run(taskId);
    db.prepare(
      `INSERT INTO admin_task_events (id, task_id, event_type, actor_id, actor_name, actor_role, old_status, new_status, note)
       VALUES (?, ?, 'auto_delayed', 'system', 'نظام المراقبة الذكي', 'system', ?, 'delayed', ?)`
    ).run(uid('tev'), taskId, prevStatus, 'تجاوزت المهمة الموعد المحدد للتنفيذ');

    const alertRes = createOrUpdateAdminAlert(
      {
        alertType: 'task_delayed',
        severity: 'urgent',
        targetRole: 'super_admin',
        entityType: 'admin_tasks',
        entityId: taskId,
        orderId: task.related_order_id ? String(task.related_order_id) : null,
        titleAr: `تأخر إنجاز مهمة: ${String(task.title_ar || '')}`,
        bodyAr: `المهمة المسندة إلى ${String(task.assigned_to_name || '')} تجاوزت الموعد المحدد.`,
        dedupeKey: `task_delayed:${taskId}`,
        occurredAt: String(task.due_at || new Date(nowMs).toISOString()),
        escalationIntervalMin: settings.escalation_interval_min,
        metadata: { task_id: taskId, assigned_to_id: task.assigned_to_id },
        nowMs,
      },
      deps
    );
    if (alertRes.created) created++;
    if (alertRes.escalated) escalated++;

    enqueueSystemPushNotification({
      targetApp: 'admin',
      recipientId: String(task.assigned_to_id),
      category: 'alert',
      channelId: 'otlobha_tasks_channel',
      titleAr: `تنبيه تأخر مهمة: ${String(task.title_ar || '')}`,
      bodyAr: 'تجاوزت هذه المهمة الوقت المحدد؛ يرجى التحديث أو الإنجاز فوراً.',
      deepLink: `task:${taskId}`,
      orderId: task.related_order_id ? String(task.related_order_id) : null,
      extraData: { task_id: taskId, task_status: 'delayed' },
    });
  }

  return { created, escalated, auto_resolved: autoResolved };
}

export function runAdminOpsAlertSweepIfStale(
  deps?: Pick<AdminOpsDeps, 'broadcastAdminEvent'>,
  minIntervalMs = 20_000
): void {
  const now = Date.now();
  if (sweepInFlight || now - lastSweepAtMs < minIntervalMs) return;
  sweepInFlight = true;
  lastSweepAtMs = now;
  try {
    runAdminOpsAlertSweep({ nowMs: now }, deps);
  } catch (err) {
    console.warn('[AdminAlertMonitor] On-demand sweep warning:', err instanceof Error ? err.message : err);
  } finally {
    sweepInFlight = false;
  }
}

export function startAdminAlertMonitor(deps: Pick<AdminOpsDeps, 'broadcastAdminEvent'>): void {
  if (alertMonitorTimer) return;
  const runSafe = () => {
    if (sweepInFlight) return;
    sweepInFlight = true;
    lastSweepAtMs = Date.now();
    try {
      runAdminOpsAlertSweep(undefined, deps);
    } catch (err) {
      console.warn('[AdminAlertMonitor] Sweep warning:', err instanceof Error ? err.message : err);
    } finally {
      sweepInFlight = false;
    }
  };
  const warmup = setTimeout(runSafe, 10_000);
  warmup.unref?.();
  alertMonitorTimer = setInterval(runSafe, 30_000);
  alertMonitorTimer.unref?.();
}

export function stopAdminAlertMonitor(): void {
  if (alertMonitorTimer) {
    clearInterval(alertMonitorTimer);
    alertMonitorTimer = null;
  }
}

function formatStageDurationAr(totalSeconds: number, prefix = ''): string {
  const secs = Math.max(0, Math.round(totalSeconds));
  let body: string;
  if (secs < 60) {
    body = `${secs} ث`;
  } else {
    const totalMin = Math.floor(secs / 60);
    if (totalMin < 60) {
      body = `${totalMin} د`;
    } else {
      const hrs = Math.floor(totalMin / 60);
      const remMin = totalMin % 60;
      body = remMin > 0 ? `${hrs} س ${remMin} د` : `${hrs} س`;
    }
  }
  return prefix ? `${prefix} ${body}` : body;
}

function findEarliestAuditMs(
  auditRows: Array<Record<string, unknown>>,
  matcher: (action: string, details: string) => boolean
): number | null {
  let earliest: number | null = null;
  for (const row of auditRows) {
    const action = String(row.action || '');
    const details = String(row.details || '');
    if (!matcher(action, details)) continue;
    const ms = parseSqlDateMs(row.created_at);
    if (ms !== null && (earliest === null || ms < earliest)) {
      earliest = ms;
    }
  }
  return earliest;
}

function buildOrderOperationalMetrics(
  order: Record<string, unknown>,
  options?: {
    auditHistory?: Array<Record<string, unknown>>;
    attempts?: Array<Record<string, unknown>>;
    sections?: Array<Record<string, unknown>>;
    nowMs?: number;
  }
) {
  const nowMs = options?.nowMs ?? Date.now();
  const auditHistory = options?.auditHistory ?? [];
  const attempts = options?.attempts ?? [];
  const sections = options?.sections ?? [];
  const status = String(order.status || '');
  const isCancelled = status === 'cancelled' || status === 'refunded';
  const isDelivered = status === 'delivered';
  const isFinished = isDelivered || isCancelled;

  const createdMs = parseSqlDateMs(order.created_at) ?? nowMs;

  // Resolve preparing_at (transition from جديد -> التجهيز)
  const auditPreparingMs = findEarliestAuditMs(
    auditHistory,
    (action, details) =>
      details.includes('preparing') ||
      details.includes('ready_for_pickup') ||
      (action === 'ORDER_MERCHANT_UPDATED' && !details.includes('cancelled'))
  );
  let readyMs = parseSqlDateMs(order.ready_at);
  if (!readyMs && sections.length > 0) {
    const secReady = sections
      .map((s) => parseSqlDateMs(s.ready_at))
      .filter((v): v is number => v !== null)
      .sort((a, b) => a - b);
    if (secReady.length > 0) readyMs = secReady[0];
  }
  const preparingMs =
    parseSqlDateMs(order.preparing_at) ??
    auditPreparingMs ??
    (readyMs && readyMs >= createdMs ? readyMs : null);

  // Resolve captain_picked_up_at / captain_assigned_at (transition from التجهيز -> مع الكابتن)
  let pickedMs = parseSqlDateMs(order.captain_picked_up_at ?? order.picked_up_at);
  if (!pickedMs && sections.length > 0) {
    const secPicked = sections
      .map((s) => parseSqlDateMs(s.captain_picked_up_at))
      .filter((v): v is number => v !== null)
      .sort((a, b) => a - b);
    if (secPicked.length > 0) pickedMs = secPicked[0];
  }
  const auditPickedMs = findEarliestAuditMs(
    auditHistory,
    (action, details) =>
      action === 'CAPTAIN_ALL_STORES_PICKED_UP' ||
      action === 'CAPTAIN_STORE_PICKED_UP' ||
      details.includes('on_the_way') ||
      details.includes('pickup_store')
  );
  if (!pickedMs) pickedMs = auditPickedMs;

  const acceptedAttemptMs = attempts
    .filter((a) => ['accepted', 'assigned'].includes(String(a.status || '')))
    .map((a) => parseSqlDateMs(a.responded_at ?? a.created_at))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b)[0] ?? null;

  const assignedMs =
    parseSqlDateMs(order.captain_assigned_at) ??
    acceptedAttemptMs ??
    findEarliestAuditMs(
      auditHistory,
      (action) => action === 'ADMIN_ORDER_ASSIGNED' || action === 'ORDER_AUTO_DISPATCHED'
    );

  // Resolve delivered_at (transition from مع الكابتن -> مكتمل)
  const auditDeliveredMs = findEarliestAuditMs(
    auditHistory,
    (_action, details) => details.includes('delivered') || details.includes('مكتمل')
  );
  const deliveredMs = parseSqlDateMs(order.delivered_at) ?? (isDelivered ? auditDeliveredMs : null);

  const stageIdx =
    status === 'pending_merchant' || status === 'awaiting_quote'
      ? 0
      : status === 'preparing' || status === 'ready_for_pickup'
      ? 1
      : status === 'pickup_store' || status === 'on_the_way'
      ? 2
      : isDelivered
      ? 3
      : 0;

  // Effective milestone boundaries (monotonically clamped >= createdMs)
  const clampMs = (v: number | null, floor: number) => (v !== null ? Math.max(floor, v) : null);
  const effectivePrepMs = clampMs(
    preparingMs ?? (stageIdx >= 1 ? readyMs ?? pickedMs ?? assignedMs ?? deliveredMs : null),
    createdMs
  );
  const effectiveCaptainMs = clampMs(
    pickedMs ?? (stageIdx >= 2 ? assignedMs ?? readyMs ?? deliveredMs : null),
    effectivePrepMs ?? createdMs
  );
  const effectiveDeliveredMs = clampMs(
    deliveredMs ?? (isDelivered ? nowMs : null),
    effectiveCaptainMs ?? effectivePrepMs ?? createdMs
  );

  const settings = getAdminAlertSettings();
  const endMs = effectiveDeliveredMs ?? nowMs;
  const waitingMin = Math.max(0, Math.floor((endMs - createdMs) / 60000));

  const buildStageEntry = (cfg: {
    key: string;
    labelAr: string;
    startMs: number | null;
    nextMs: number | null;
    isCurrent: boolean;
    isCompleted: boolean;
    delayThresholdMin: number;
    isTotalNode?: boolean;
  }) => {
    if (cfg.isTotalNode) {
      if (isDelivered && effectiveDeliveredMs !== null) {
        const secs = Math.max(0, Math.round((effectiveDeliveredMs - createdMs) / 1000));
        const mins = Math.floor(secs / 60);
        return {
          key: cfg.key,
          label_ar: cfg.labelAr,
          started_at: new Date(effectiveDeliveredMs).toISOString(),
          ended_at: new Date(effectiveDeliveredMs).toISOString(),
          duration_seconds: secs,
          duration_minutes: mins,
          duration_label_ar: formatStageDurationAr(secs, 'إجمالي'),
          is_ongoing: false,
          is_completed: true,
          is_delayed: mins >= settings.delivery_delay_min,
        };
      }
      return {
        key: cfg.key,
        label_ar: cfg.labelAr,
        started_at: null,
        ended_at: null,
        duration_seconds: null,
        duration_minutes: null,
        duration_label_ar: isCancelled ? 'ملغي' : '—',
        is_ongoing: false,
        is_completed: false,
        is_delayed: false,
      };
    }

    if (cfg.startMs === null) {
      return {
        key: cfg.key,
        label_ar: cfg.labelAr,
        started_at: null,
        ended_at: null,
        duration_seconds: null,
        duration_minutes: null,
        duration_label_ar: '—',
        is_ongoing: false,
        is_completed: false,
        is_delayed: false,
      };
    }

    if (cfg.nextMs !== null && cfg.isCompleted) {
      const secs = Math.max(0, Math.round((cfg.nextMs - cfg.startMs) / 1000));
      const mins = Math.floor(secs / 60);
      return {
        key: cfg.key,
        label_ar: cfg.labelAr,
        started_at: new Date(cfg.startMs).toISOString(),
        ended_at: new Date(cfg.nextMs).toISOString(),
        duration_seconds: secs,
        duration_minutes: mins,
        duration_label_ar: formatStageDurationAr(secs),
        is_ongoing: false,
        is_completed: true,
        is_delayed: mins >= cfg.delayThresholdMin,
      };
    }

    if (cfg.isCurrent && !isFinished) {
      const secs = Math.max(0, Math.round((nowMs - cfg.startMs) / 1000));
      const mins = Math.floor(secs / 60);
      return {
        key: cfg.key,
        label_ar: cfg.labelAr,
        started_at: new Date(cfg.startMs).toISOString(),
        ended_at: null,
        duration_seconds: secs,
        duration_minutes: mins,
        duration_label_ar: formatStageDurationAr(secs, 'منذ'),
        is_ongoing: true,
        is_completed: false,
        is_delayed: mins >= cfg.delayThresholdMin,
      };
    }

    return {
      key: cfg.key,
      label_ar: cfg.labelAr,
      started_at: new Date(cfg.startMs).toISOString(),
      ended_at: cfg.nextMs ? new Date(cfg.nextMs).toISOString() : null,
      duration_seconds: null,
      duration_minutes: null,
      duration_label_ar: '—',
      is_ongoing: false,
      is_completed: cfg.isCompleted,
      is_delayed: false,
    };
  };

  const stageDurations = [
    buildStageEntry({
      key: 'new',
      labelAr: 'جديد',
      startMs: createdMs,
      nextMs: effectivePrepMs,
      isCurrent: !isCancelled && stageIdx === 0,
      isCompleted: !isCancelled && stageIdx > 0,
      delayThresholdMin: settings.merchant_accept_delay_min,
    }),
    buildStageEntry({
      key: 'preparing',
      labelAr: 'التجهيز',
      startMs: effectivePrepMs,
      nextMs: effectiveCaptainMs,
      isCurrent: !isCancelled && stageIdx === 1,
      isCompleted: !isCancelled && stageIdx > 1,
      delayThresholdMin: settings.merchant_prep_delay_min,
    }),
    buildStageEntry({
      key: 'with_captain',
      labelAr: 'مع الكابتن',
      startMs: effectiveCaptainMs,
      nextMs: effectiveDeliveredMs,
      isCurrent: !isCancelled && stageIdx === 2,
      isCompleted: !isCancelled && stageIdx > 2,
      delayThresholdMin: Math.max(15, settings.captain_stalled_min * 2),
    }),
    buildStageEntry({
      key: 'completed',
      labelAr: 'مكتمل',
      startMs: effectiveDeliveredMs,
      nextMs: effectiveDeliveredMs,
      isCurrent: isDelivered,
      isCompleted: isDelivered,
      delayThresholdMin: settings.delivery_delay_min,
      isTotalNode: true,
    }),
  ];

  let stallReason: string | null = null;
  let requiredAction: string | null = null;
  if (!isFinished) {
    if (!order.captain_id && waitingMin >= settings.unassigned_alert_min) {
      stallReason = `لم يتم إسناد كابتن منذ ${waitingMin} دقيقة`;
      requiredAction = 'إسناد طلب لكابتن متاح أو متابعة المحاولات';
    } else if ((status === 'pending_merchant' || status === 'awaiting_quote') && waitingMin >= settings.merchant_accept_delay_min) {
      stallReason = `تأخر قبول المتجر منذ ${waitingMin} دقيقة`;
      requiredAction = 'التواصل مع المتجر لتأكيد الطلب';
    } else if (status === 'preparing' && waitingMin >= settings.merchant_prep_delay_min) {
      stallReason = `تأخر التجهيز داخل المتجر منذ ${waitingMin} دقيقة`;
      requiredAction = 'متابعة التجهيز مع المتجر';
    } else if (waitingMin >= settings.delivery_delay_min) {
      stallReason = `تجاوز الطلب مدة التوصيل (${waitingMin} دقيقة)`;
      requiredAction = 'متابعة الكابتن والعميل فوراً';
    }
  }

  return {
    waiting_minutes: waitingMin,
    delay_minutes: Math.max(0, waitingMin - settings.unassigned_alert_min),
    stall_reason: stallReason,
    required_action: requiredAction,
    stage_durations: stageDurations,
    timestamps: {
      created_at: order.created_at || null,
      preparing_at: effectivePrepMs ? new Date(effectivePrepMs).toISOString() : null,
      ready_at: readyMs ? new Date(readyMs).toISOString() : null,
      captain_assigned_at: assignedMs ? new Date(assignedMs).toISOString() : null,
      captain_picked_up_at: effectiveCaptainMs ? new Date(effectiveCaptainMs).toISOString() : null,
      picked_up_at: effectiveCaptainMs ? new Date(effectiveCaptainMs).toISOString() : null,
      delivered_at: effectiveDeliveredMs ? new Date(effectiveDeliveredMs).toISOString() : null,
    },
  };
}

export function registerAdminOpsRoutes(app: Express, deps: AdminOpsDeps): void {
  initAdminOpsSchema();

  // 1. Canonical 4-role RBAC definition endpoint
  app.get('/api/admin/rbac/roles', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req, res) => {
    const roles = CANONICAL_ADMIN_ROLES.map((code) => ({
      ...ADMIN_RBAC_ROLE_DEFINITIONS[code],
      default_services: DEFAULT_SERVICES_BY_ROLE[code] || [],
    }));
    res.json({ ok: true, roles });
  });

  app.get('/api/admin/rbac/services', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req, res) => {
    res.json({
      ok: true,
      groups: ADMIN_SERVICE_GROUPS,
      services: ADMIN_DELEGATABLE_SERVICES,
      defaults_by_role: DEFAULT_SERVICES_BY_ROLE,
    });
  });

  // 2. Role-scoped Dashboard Overview
  app.get('/api/admin/dashboard', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req, res) => {
    runAdminOpsAlertSweepIfStale(deps);
    const auth = req.auth!;
    const canOps = hasAuthPermission(auth, 'orders.view', 'captains.monitor', 'merchants.verify');
    const canSupport = hasAuthPermission(auth, 'complaints.resolve', 'support.manage', 'chat.view');
    const canFinance = hasAuthPermission(auth, 'ledger.view', 'settlements.approve', 'reports.export');
    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');

    const alertsOpen = (
      db.prepare("SELECT COUNT(*) as c FROM admin_alerts WHERE status IN ('open','escalated')").get() as { c: number }
    ).c;
    const alertsUrgent = (
      db.prepare("SELECT COUNT(*) as c FROM admin_alerts WHERE status IN ('open','escalated') AND severity = 'urgent'").get() as { c: number }
    ).c;

    const myTasksOpen = (
      db
        .prepare("SELECT COUNT(*) as c FROM admin_tasks WHERE assigned_to_id = ? AND status IN ('new','in_progress','delayed')")
        .get(auth.id) as { c: number }
    ).c;
    const tasksNew = (
      db
        .prepare(isSuper ? "SELECT COUNT(*) as c FROM admin_tasks WHERE status = 'new'" : "SELECT COUNT(*) as c FROM admin_tasks WHERE assigned_to_id = ? AND status = 'new'")
        .get(...(isSuper ? [] : [auth.id])) as { c: number }
    ).c;
    const tasksInProgress = (
      db
        .prepare(isSuper ? "SELECT COUNT(*) as c FROM admin_tasks WHERE status = 'in_progress'" : "SELECT COUNT(*) as c FROM admin_tasks WHERE assigned_to_id = ? AND status = 'in_progress'")
        .get(...(isSuper ? [] : [auth.id])) as { c: number }
    ).c;
    const tasksCompleted = (
      db
        .prepare(isSuper ? "SELECT COUNT(*) as c FROM admin_tasks WHERE status = 'completed'" : "SELECT COUNT(*) as c FROM admin_tasks WHERE assigned_to_id = ? AND status = 'completed'")
        .get(...(isSuper ? [] : [auth.id])) as { c: number }
    ).c;
    const tasksDelayed = (
      db
        .prepare(isSuper ? "SELECT COUNT(*) as c FROM admin_tasks WHERE status = 'delayed'" : "SELECT COUNT(*) as c FROM admin_tasks WHERE assigned_to_id = ? AND status = 'delayed'")
        .get(...(isSuper ? [] : [auth.id])) as { c: number }
    ).c;

    const payload: Record<string, unknown> = {
      role: auth.role,
      role_name_ar: auth.roleNameAr || ADMIN_RBAC_ROLE_DEFINITIONS[auth.role as keyof typeof ADMIN_RBAC_ROLE_DEFINITIONS]?.name_ar || auth.role,
      permissions: auth.permissions,
      alerts_open: alertsOpen,
      alerts_urgent: alertsUrgent,
      alerts: {
        open: alertsOpen,
        urgent: alertsUrgent,
      },
      tasks: {
        new_count: tasksNew,
        in_progress_count: tasksInProgress,
        completed_count: tasksCompleted,
        delayed_count: tasksDelayed,
        my_open_count: myTasksOpen,
        total_open: tasksNew + tasksInProgress + tasksDelayed,
      },
    };

    if (canOps || isSuper) {
      const ordersTotal = (db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }).c;
      const ordersCompleted = (
        db.prepare("SELECT COUNT(*) as c FROM orders WHERE status = 'delivered'").get() as { c: number }
      ).c;
      const ordersActive = (
        db.prepare("SELECT COUNT(*) as c FROM orders WHERE status NOT IN ('delivered','cancelled','refunded')").get() as { c: number }
      ).c;
      const ordersUnassigned = (
        db.prepare("SELECT COUNT(*) as c FROM orders WHERE captain_id IS NULL AND status NOT IN ('delivered','cancelled','refunded')").get() as { c: number }
      ).c;
      const ordersToday = (
        db.prepare("SELECT COUNT(*) as c FROM orders WHERE date(created_at) = date('now')").get() as { c: number }
      ).c;
      const ordersPrev7d = (
        db.prepare("SELECT COUNT(*) as c FROM orders WHERE created_at >= datetime('now', '-14 days') AND created_at < datetime('now', '-7 days')").get() as { c: number }
      ).c;
      const ordersLast7d = (
        db.prepare("SELECT COUNT(*) as c FROM orders WHERE created_at >= datetime('now', '-7 days')").get() as { c: number }
      ).c;
      const growthPct =
        ordersPrev7d > 0
          ? Math.round(((ordersLast7d - ordersPrev7d) / ordersPrev7d) * 100)
          : ordersLast7d > 0
          ? 100
          : 0;
      const ordersDelayed = (
        db
          .prepare(
            "SELECT COUNT(DISTINCT order_id) as c FROM admin_alerts WHERE order_id IS NOT NULL AND status IN ('open','escalated')"
          )
          .get() as { c: number }
      ).c;
      const captainsAvailable = (
        db.prepare("SELECT COUNT(*) as c FROM captains WHERE verification_status = 'approved' AND availability_status = 'available'").get() as { c: number }
      ).c;
      const captainsBusy = (
        db.prepare("SELECT COUNT(*) as c FROM captains WHERE verification_status = 'approved' AND availability_status = 'busy'").get() as { c: number }
      ).c;
      const captainsPending = (
        db.prepare("SELECT COUNT(*) as c FROM captains WHERE verification_status != 'approved'").get() as { c: number }
      ).c;
      const captainsTotal = (db.prepare('SELECT COUNT(*) as c FROM captains').get() as { c: number }).c;
      const merchantsOpen = (db.prepare("SELECT COUNT(*) as c FROM merchants WHERE is_open_now = 1 AND verification_status = 'approved'").get() as { c: number }).c;
      const merchantsPending = (db.prepare("SELECT COUNT(*) as c FROM merchants WHERE verification_status != 'approved'").get() as { c: number }).c;
      const merchantsTotal = (db.prepare('SELECT COUNT(*) as c FROM merchants').get() as { c: number }).c;

      const dailyRows = db
        .prepare(
          `SELECT date(created_at) as d, COUNT(*) as c
           FROM orders
           WHERE created_at >= date('now', '-6 days')
           GROUP BY date(created_at)
           ORDER BY d ASC`
        )
        .all() as Array<{ d: string; c: number }>;
      const dailyMap = new Map(dailyRows.map((r) => [r.d, Number(r.c || 0)]));
      const dayNamesAr = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      const series7d: Array<{ date: string; label_ar: string; count: number }> = [];
      for (let i = 6; i >= 0; i--) {
        const dt = new Date(Date.now() - i * 86400000);
        const isoDate = dt.toISOString().slice(0, 10);
        series7d.push({
          date: isoDate,
          label_ar: dayNamesAr[dt.getUTCDay()] || isoDate.slice(5),
          count: dailyMap.get(isoDate) ?? 0,
        });
      }

      const recentOrders = db
        .prepare(
          `SELECT id, order_number, customer_name, merchant_name, captain_name, status, total_amount, created_at
           FROM orders
           ORDER BY created_at DESC
           LIMIT 6`
        )
        .all();

      payload.operations = {
        orders_total: ordersTotal,
        orders_completed: ordersCompleted,
        orders_active: ordersActive,
        orders_in_progress: ordersActive,
        orders_unassigned: ordersUnassigned,
        orders_delayed: ordersDelayed,
        orders_today: ordersToday,
        growth_pct: growthPct,
        captains_available: captainsAvailable,
        captains_busy: captainsBusy,
        captains_pending: captainsPending,
        captains_total: captainsTotal,
        merchants_open: merchantsOpen,
        merchants_pending: merchantsPending,
        merchants_total: merchantsTotal,
      };
      payload.orders_series_7d = series7d;
      payload.recent_orders = recentOrders;
    }

    if (canSupport || isSuper) {
      const complaintsOpen = (
        db.prepare("SELECT COUNT(*) as c FROM complaints WHERE status IN ('open','investigating','escalated')").get() as { c: number }
      ).c;
      const ticketsOpen = (
        db.prepare("SELECT COUNT(*) as c FROM support_tickets WHERE status IN ('open','in_progress')").get() as { c: number }
      ).c;
      const activeChats = (
        db.prepare("SELECT COUNT(DISTINCT order_id) as c FROM order_chat_messages WHERE created_at >= datetime('now', '-24 hours')").get() as { c: number }
      ).c;
      payload.support = {
        complaints_open: complaintsOpen,
        tickets_open: ticketsOpen,
        active_order_chats: activeChats,
        active_order_chats_24h: activeChats,
      };
    }

    if (canFinance || isSuper) {
      const gmvRow = db
        .prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM orders WHERE status != 'cancelled'")
        .get() as { total: number };
      const revTodayRow = db
        .prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM orders WHERE status != 'cancelled' AND date(created_at) = date('now')")
        .get() as { total: number };
      const revRow = db
        .prepare("SELECT COALESCE(SUM(credit), 0) as total FROM ledger_entries WHERE account_type = 'platform_revenue'")
        .get() as { total: number };
      const settlementsPendingRow = db
        .prepare("SELECT COUNT(*) as cnt, COALESCE(SUM(net_payout), 0) as total FROM settlements WHERE status IN ('requested','approved')")
        .get() as { cnt: number; total: number };
      const refundsRow = db
        .prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM orders WHERE status = 'refunded'")
        .get() as { total: number };
      payload.finance = {
        gmv_total: Number(gmvRow.total.toFixed(2)),
        revenue_today: Number(revTodayRow.total.toFixed(2)),
        platform_revenue: Number(revRow.total.toFixed(2)),
        settlements_pending: Number(settlementsPendingRow.total.toFixed(2)),
        settlements_pending_count: Number(settlementsPendingRow.cnt || 0),
        settlements_pending_amount: Number(settlementsPendingRow.total.toFixed(2)),
        refunds_total: Number(refundsRow.total.toFixed(2)),
        refunded_total: Number(refundsRow.total.toFixed(2)),
      };
    }

    if (isSuper) {
      const adminsActive = (db.prepare('SELECT COUNT(*) as c FROM admin_users WHERE is_active = 1').get() as { c: number }).c;
      const auditCount24h = (
        db.prepare("SELECT COUNT(*) as c FROM audit_logs WHERE created_at >= datetime('now', '-24 hours')").get() as { c: number }
      ).c;
      payload.governance = {
        active_admins: adminsActive,
        audit_events_24h: auditCount24h,
      };
    }

    res.json({ ok: true, dashboard: payload });
  });

  // 3. Detailed Order Timeline + Dispatch Attempts + Delay Metrics
  app.get(
    '/api/admin/orders/:id/details',
    requireAuth,
    requirePermission('orders.view', 'orders.reassign', 'complaints.resolve'),
    (req, res) => {
      const { id } = req.params;
      const order = db
        .prepare(
          `SELECT o.*,
                  c.phone as captain_phone,
                  c.full_name as captain_full_name,
                  c.lat as captain_lat,
                  c.lng as captain_lng,
                  c.location_updated_at as captain_location_updated_at,
                  c.availability_status as captain_availability,
                  m.phone as merchant_phone,
                  m.whatsapp_phone as merchant_whatsapp_phone,
                  m.business_name_ar as merchant_business_name_ar
           FROM orders o
           LEFT JOIN captains c ON c.id = o.captain_id
           LEFT JOIN merchants m ON m.id = o.merchant_id
           WHERE o.id = ?`
        )
        .get(id) as Record<string, unknown> | undefined;
      if (!order) {
        return res.status(404).json({ error: 'الطلب غير موجود' });
      }
      runAdminOpsAlertSweepIfStale(deps);
      const sections = deps.getOrderStoreSections(id);
      const attempts = db
        .prepare('SELECT * FROM order_dispatch_attempts WHERE order_id = ? ORDER BY attempt_number ASC, created_at ASC')
        .all(id) as Array<Record<string, unknown>>;
      const auditHistory = db
        .prepare("SELECT * FROM audit_logs WHERE entity_type = 'orders' AND entity_id = ? ORDER BY created_at DESC LIMIT 40")
        .all(id) as Array<Record<string, unknown>>;
      const alerts = db
        .prepare('SELECT * FROM admin_alerts WHERE order_id = ? ORDER BY created_at DESC LIMIT 20')
        .all(id);
      const metrics = buildOrderOperationalMetrics(order, {
        auditHistory,
        attempts,
        sections: sections as Array<Record<string, unknown>>,
      });

      const primaryMerchantPhone = String(order.merchant_phone || '').trim();
      const primaryMerchantWhatsapp = String(order.merchant_whatsapp_phone || primaryMerchantPhone).trim();
      const primaryCaptainPhone = String(order.captain_phone || '').trim();

      const merchantContactsMap = new Map<
        string,
        { merchant_id: string; merchant_name: string; prep_status: string; phone: string; whatsapp_phone: string }
      >();

      const sectionList = Array.isArray(sections) ? (sections as Array<Record<string, unknown>>) : [];
      if (sectionList.length > 0) {
        const lookupMerchantStmt = db.prepare(
          'SELECT id, business_name_ar, phone, whatsapp_phone FROM merchants WHERE id = ?'
        );
        for (const sec of sectionList) {
          const mid = String(sec.merchant_id || '').trim();
          if (!mid || merchantContactsMap.has(mid)) continue;
          const mRow = lookupMerchantStmt.get(mid) as Record<string, unknown> | undefined;
          const mPhone = String(mRow?.phone || '').trim();
          const mWa = String(mRow?.whatsapp_phone || mPhone).trim();
          merchantContactsMap.set(mid, {
            merchant_id: mid,
            merchant_name: String(sec.merchant_name || mRow?.business_name_ar || order.merchant_name || 'المتجر').trim(),
            prep_status: String(sec.prep_status || order.status || ''),
            phone: mPhone,
            whatsapp_phone: mWa,
          });
        }
      }

      if (merchantContactsMap.size === 0 && (order.merchant_id || order.merchant_name)) {
        const mid = String(order.merchant_id || 'primary');
        merchantContactsMap.set(mid, {
          merchant_id: mid,
          merchant_name: String(order.merchant_business_name_ar || order.merchant_name || 'المتجر').trim(),
          prep_status: String(order.status || ''),
          phone: primaryMerchantPhone,
          whatsapp_phone: primaryMerchantWhatsapp,
        });
      }

      const merchantContacts = Array.from(merchantContactsMap.values());
      const mappedOrder = deps.mapOrderRowWithSections(order, sections, req.auth) as Record<string, unknown>;
      mappedOrder.captain_phone = primaryCaptainPhone || null;
      mappedOrder.merchant_phone = primaryMerchantPhone || merchantContacts[0]?.phone || null;
      mappedOrder.merchant_whatsapp_phone =
        primaryMerchantWhatsapp || merchantContacts[0]?.whatsapp_phone || null;

      const contactInfo = {
        merchant: merchantContacts[0]
          ? {
              id: merchantContacts[0].merchant_id,
              name: merchantContacts[0].merchant_name,
              phone: merchantContacts[0].phone || null,
              whatsapp_phone: merchantContacts[0].whatsapp_phone || null,
            }
          : null,
        merchants: merchantContacts,
        captain: order.captain_id
          ? {
              id: String(order.captain_id),
              name: String(order.captain_full_name || order.captain_name || '').trim() || null,
              phone: primaryCaptainPhone || null,
            }
          : null,
      };

      res.json({
        ok: true,
        order: mappedOrder,
        contact_info: contactInfo,
        operational_metrics: metrics,
        dispatch_attempts: attempts,
        audit_history: auditHistory,
        alerts,
      });
    }
  );

  // 4. Conflict-Safe & Idempotent Order Assignment / Reassignment
  app.post(
    '/api/admin/orders/:id/assign',
    requireAuth,
    requirePermission('orders.reassign', 'dispatch.manage'),
    (req, res) => {
      const auth = req.auth!;
      if (!canAssignOrReassignOrders(auth)) {
        return res.status(403).json({ error: 'صلاحيات دورك الوظيفي لا تسمح بإسناد الطلبات' });
      }
      const id = String(req.params.id);
      const scope = `admin_assign_${id}`;
      if (sendIdemReplay(req, res, scope, auth.id)) return;

      const { captain_id, expected_captain_id, expected_status, reason } = req.body as {
        captain_id?: string | null;
        expected_captain_id?: string | null;
        expected_status?: string | null;
        reason?: string;
      };

      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!order) {
        return res.status(404).json({ error: 'الطلب غير موجود' });
      }
      if (['delivered', 'cancelled', 'refunded'].includes(String(order.status))) {
        return res.status(409).json({ error: 'لا يمكن إسناد طلب منتهي أو ملغي' });
      }
      if (expected_status !== undefined && expected_status !== null && String(order.status) !== String(expected_status)) {
        return res.status(409).json({ error: 'تغيرت حالة الطلب على السيرفر بواسطة عملية أخرى، يرجى التحديث والمحاولة مجدداً' });
      }
      if (
        expected_captain_id !== undefined &&
        String(order.captain_id || '') !== String(expected_captain_id || '')
      ) {
        return res.status(409).json({ error: 'تم إسناد هذا الطلب لكابتن آخر بالفعل قبل قليل' });
      }

      const targetCapId = captain_id ? String(captain_id).trim() : '';
      if (!targetCapId) {
        return res.status(400).json({ error: 'يرجى تحديد الكابتن المطلوب إسناد الطلب إليه' });
      }

      const cap = db.prepare('SELECT * FROM captains WHERE id = ?').get(targetCapId) as Record<string, unknown> | undefined;
      if (!cap) {
        return res.status(404).json({ error: 'الكابتن المختار غير موجود' });
      }
      if (String(cap.verification_status) !== 'approved') {
        return res.status(400).json({ error: 'لا يمكن إسناد الطلب لكابتن غير معتمد' });
      }
      const compat = deps.isCaptainCompatibleWithService(cap, 'stores');
      if (!compat.compatible) {
        return res.status(400).json({ error: compat.reason || 'مركبة الكابتن غير متوافقة مع هذا الطلب' });
      }
      const restriction = deps.getOrderDedicatedCaptainRestriction({ orderId: id });
      if (restriction.restricted && !restriction.allowedCaptainIds.includes(targetCapId)) {
        return res.status(403).json({ error: 'هذا المتجر مقيد بطيارين مخصصين فقط' });
      }

      const capName = String(cap.full_name || 'كابتن اطلبها');
      const txResult = db.transaction(() => {
        const whereOld = expected_captain_id !== undefined
          ? "WHERE id = ? AND COALESCE(captain_id, '') = ?"
          : 'WHERE id = ?';
        const args = expected_captain_id !== undefined
          ? [targetCapId, capName, id, String(expected_captain_id || '')]
          : [targetCapId, capName, id];
        const info = db
          .prepare(
            `UPDATE orders SET captain_id = ?, captain_name = ?, captain_assigned_at = COALESCE(captain_assigned_at, datetime('now')) ${whereOld}`
          )
          .run(...args);
        if (info.changes === 0) return false;

        recordOrderDispatchAttempt({
          orderId: id,
          captainId: targetCapId,
          captainName: capName,
          status: 'accepted',
          reason: reason?.trim() || 'إسناد إداري مباشر من تطبيق الإدارة',
          triggeredBy: auth.fullName,
        });
        return true;
      })();

      if (!txResult) {
        return res.status(409).json({ error: 'تعارض في إسناد الطلب — تم تعديله بواسطة مشرف آخر' });
      }

      deps.ensureOrderChatStarter(id, capName);
      autoResolveAdminAlerts(
        {
          orderId: id,
          alertTypes: ['order_unassigned_5m', 'order_unassigned_urgent'],
          actionTaken: `تم إسناد الطلب إلى ${capName} بواسطة ${auth.fullName}`,
        },
        deps
      );

      deps.broadcastOrderChat(id, {
        type: 'order:status',
        order_id: id,
        status: String(order.status),
        captain_id: targetCapId,
        captain_name: capName,
      });

      enqueueSystemPushNotification({
        targetApp: 'captain',
        targetZone: String(order.zone_name || 'all'),
        recipientId: targetCapId,
        category: 'operational',
        titleAr: `إسناد طلب إداري #${String(order.order_number)}`,
        bodyAr: `أسندت الإدارة لك الطلب #${String(order.order_number)} (${String(order.merchant_name || '')}).`,
        deepLink: 'order',
        orderId: id,
        status: String(order.status),
        channelId: 'otlobha_dispatch_channel',
        sentBy: auth.fullName,
      });

      recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'ADMIN_ORDER_ASSIGNED',
        entity_type: 'orders',
        entity_id: id,
        reason: reason || null,
        details: `إسناد الطلب #${String(order.order_number)} إلى الكابتن ${capName} (${targetCapId})`,
      });

      const body = { ok: true, order_id: id, captain_id: targetCapId, captain_name: capName };
      const idemKey = extractIdempotencyKey(req);
      if (idemKey) {
        saveIdempotentResponse({ idempotencyKey: idemKey, scope, actorId: auth.id, statusCode: 200, body });
      }
      return res.json(body);
    }
  );

  // 5. Alerts Center & Escalation Workflow
  app.get('/api/admin/alerts', requireAuth, requirePermission('alerts.view', 'orders.view', 'complaints.resolve', 'ledger.view'), (req, res) => {
    runAdminOpsAlertSweepIfStale(deps);
    const auth = req.auth!;
    const statusFilter = String(req.query.status || '').trim();
    const severityFilter = String(req.query.severity || '').trim();
    const clauses: string[] = [];
    const params: unknown[] = [];

    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');
    if (!isSuper) {
      // Role-filtered visibility unless super_admin
      if (auth.role === 'customer_support') {
        clauses.push("target_role = 'customer_support'");
      } else if (auth.role === 'finance_manager') {
        clauses.push("target_role = 'finance_manager'");
      } else if (auth.role === 'operations_manager') {
        clauses.push("target_role IN ('operations_manager', 'customer_support')");
      } else {
        clauses.push('target_role = ?');
        params.push(auth.role);
      }
    }

    if (statusFilter === 'active') {
      clauses.push("status IN ('open', 'acknowledged', 'escalated')");
    } else if (statusFilter && statusFilter !== 'all') {
      clauses.push('status = ?');
      params.push(statusFilter);
    }
    if (severityFilter && severityFilter !== 'all') {
      clauses.push('severity = ?');
      params.push(severityFilter);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const alerts = db
      .prepare(`SELECT * FROM admin_alerts ${whereSql} ORDER BY CASE severity WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END, created_at DESC LIMIT 150`)
      .all(...params);

    res.json({ ok: true, alerts });
  });

  app.post('/api/admin/alerts/sweep', requireAuth, requireRole('super_admin', 'operations_manager'), (_req, res) => {
    const result = runAdminOpsAlertSweep(undefined, deps);
    res.json({ ok: true, ...result });
  });

  app.post('/api/admin/alerts/:id/ack', requireAuth, requirePermission('alerts.ack', 'alerts.view', 'orders.view', 'complaints.resolve', 'ledger.view'), (req, res) => {
    const auth = req.auth!;
    const id = String(req.params.id);
    const { action_taken } = req.body as { action_taken?: string };
    const existing = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return res.status(404).json({ error: 'التنبيه غير موجود' });
    if (String(existing.status) === 'resolved') {
      return res.status(409).json({ error: 'تم حل هذا التنبيه بالفعل' });
    }
    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE admin_alerts
      SET status = CASE WHEN status = 'open' THEN 'acknowledged' ELSE status END,
          assigned_admin_id = COALESCE(assigned_admin_id, ?),
          assigned_admin_name = COALESCE(assigned_admin_name, ?),
          action_taken = COALESCE(?, action_taken),
          updated_at = ?
      WHERE id = ?
    `).run(auth.id, auth.fullName, action_taken?.trim() || 'تم استلام التنبيه وجارٍ المتابعة', nowIso, id);

    const updated = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown>;
    deps.broadcastAdminEvent({ type: 'admin:alert_updated', alert: updated });
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'ADMIN_ALERT_ACKNOWLEDGED',
      entity_type: 'admin_alerts',
      entity_id: id,
      details: `استلام التنبيه "${String(existing.title_ar)}"${action_taken ? `: ${action_taken}` : ''}`,
    });
    res.json({ ok: true, alert: updated });
  });

  app.post('/api/admin/alerts/:id/resolve', requireAuth, requirePermission('alerts.resolve', 'alerts.ack', 'orders.reassign', 'complaints.resolve', 'settlements.approve'), (req, res) => {
    const auth = req.auth!;
    const id = String(req.params.id);
    const { action_taken } = req.body as { action_taken?: string };
    const existing = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return res.status(404).json({ error: 'التنبيه غير موجود' });

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE admin_alerts
      SET status = 'resolved',
          assigned_admin_id = COALESCE(assigned_admin_id, ?),
          assigned_admin_name = COALESCE(assigned_admin_name, ?),
          action_taken = ?,
          resolved_by_id = ?,
          resolved_by_name = ?,
          resolved_at = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      auth.id,
      auth.fullName,
      action_taken?.trim() || 'تم حل المشكلة وإغلاق التنبيه',
      auth.id,
      auth.fullName,
      nowIso,
      nowIso,
      id
    );
    const updated = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown>;
    deps.broadcastAdminEvent({ type: 'admin:alert_resolved', alert: updated });
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'ADMIN_ALERT_RESOLVED',
      entity_type: 'admin_alerts',
      entity_id: id,
      details: `إغلاق وحل التنبيه "${String(existing.title_ar)}": ${action_taken?.trim() || 'تم الحل'}`,
    });
    res.json({ ok: true, alert: updated });
  });

  app.post('/api/admin/alerts/:id/escalate', requireAuth, requirePermission('alerts.escalate', 'complaints.resolve', 'orders.view'), (req, res) => {
    const auth = req.auth!;
    const id = String(req.params.id);
    const { target_role, note } = req.body as { target_role?: 'operations_manager' | 'super_admin'; note?: string };
    const existing = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return res.status(404).json({ error: 'التنبيه غير موجود' });

    const nextTarget = target_role === 'operations_manager' ? 'operations_manager' : 'super_admin';
    const nextEsc = Number(existing.escalation_level || 0) + 1;
    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE admin_alerts
      SET status = 'escalated',
          severity = 'urgent',
          target_role = ?,
          escalation_level = ?,
          action_taken = ?,
          last_notified_at = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      nextTarget,
      nextEsc,
      note?.trim() || `تصعيد يدوي بواسطة ${auth.fullName}`,
      nowIso,
      nowIso,
      id
    );
    const updated = db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as Record<string, unknown>;
    dispatchAdminAlertPushAndWs(updated, deps);
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'ADMIN_ALERT_ESCALATED_MANUAL',
      entity_type: 'admin_alerts',
      entity_id: id,
      details: `تصعيد التنبيه "${String(existing.title_ar)}" إلى ${nextTarget}${note ? ` — ${note}` : ''}`,
    });
    res.json({ ok: true, alert: updated });
  });

  // 6. Super Admin Alert Settings
  app.get('/api/admin/alert-settings', requireAuth, requireRole('super_admin', 'operations_manager'), (_req, res) => {
    res.json({ ok: true, settings: getAdminAlertSettings() });
  });

  app.put('/api/admin/alert-settings', requireAuth, requireRole('super_admin'), (req, res) => {
    const auth = req.auth!;
    const body = req.body as Partial<AlertSettingsRecord>;
    const cur = getAdminAlertSettings();
    const clampInt = (v: unknown, def: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
    };

    const next = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : cur.enabled,
      unassigned_alert_min: clampInt(body.unassigned_alert_min, cur.unassigned_alert_min, 1, 120),
      unassigned_urgent_min: clampInt(body.unassigned_urgent_min, cur.unassigned_urgent_min, 2, 180),
      max_assign_attempts_urgent: clampInt(body.max_assign_attempts_urgent, cur.max_assign_attempts_urgent, 1, 20),
      merchant_accept_delay_min: clampInt(body.merchant_accept_delay_min, cur.merchant_accept_delay_min, 1, 120),
      merchant_prep_delay_min: clampInt(body.merchant_prep_delay_min, cur.merchant_prep_delay_min, 2, 180),
      captain_stalled_min: clampInt(body.captain_stalled_min, cur.captain_stalled_min, 1, 120),
      delivery_delay_min: clampInt(body.delivery_delay_min, cur.delivery_delay_min, 5, 360),
      escalation_interval_min: clampInt(body.escalation_interval_min, cur.escalation_interval_min, 1, 120),
    };

    db.prepare(`
      UPDATE admin_alert_settings
      SET enabled = ?, unassigned_alert_min = ?, unassigned_urgent_min = ?, max_assign_attempts_urgent = ?,
          merchant_accept_delay_min = ?, merchant_prep_delay_min = ?, captain_stalled_min = ?,
          delivery_delay_min = ?, escalation_interval_min = ?, updated_by = ?, updated_at = datetime('now')
      WHERE id = 1
    `).run(
      next.enabled ? 1 : 0,
      next.unassigned_alert_min,
      next.unassigned_urgent_min,
      next.max_assign_attempts_urgent,
      next.merchant_accept_delay_min,
      next.merchant_prep_delay_min,
      next.captain_stalled_min,
      next.delivery_delay_min,
      next.escalation_interval_min,
      auth.fullName
    );

    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'ADMIN_ALERT_SETTINGS_UPDATED',
      entity_type: 'admin_alert_settings',
      entity_id: '1',
      details: `تعديل إعدادات التنبيهات الذكية: إسناد ${next.unassigned_alert_min}د / عاجل ${next.unassigned_urgent_min}د (${next.max_assign_attempts_urgent} محاولات)`,
    });

    res.json({ ok: true, settings: getAdminAlertSettings() });
  });

  // 7. Operations Fleet & Stores Overviews
  app.get('/api/admin/captains/overview', requireAuth, requirePermission('captains.monitor', 'captains.review', 'orders.reassign'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT c.id, c.full_name, c.phone, c.zone_name, c.vehicle_type, c.vehicle_model, c.plate_number,
                c.verification_status, c.availability_status, c.lat, c.lng, c.location_updated_at,
                c.cash_on_hand, c.cash_limit, c.rating_avg, c.acceptance_rate, c.completed_count,
                (SELECT COUNT(*) FROM orders o WHERE o.captain_id = c.id AND o.status NOT IN ('delivered','cancelled','refunded')) as active_orders_count
         FROM captains c
         ORDER BY CASE c.availability_status WHEN 'available' THEN 0 WHEN 'busy' THEN 1 ELSE 2 END, c.completed_count DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const enriched: Array<Record<string, unknown>> = rows.map((r) => ({
      ...r,
      cash_on_hand: Number(Number(r.cash_on_hand || 0).toFixed(2)),
      cash_due_to_platform: Number(Number(r.cash_on_hand || 0).toFixed(2)),
    }));
    const summary = {
      total: enriched.length,
      available: enriched.filter((r) => r.verification_status === 'approved' && r.availability_status === 'available').length,
      busy: enriched.filter((r) => r.verification_status === 'approved' && r.availability_status === 'busy').length,
      offline: enriched.filter((r) => r.availability_status === 'offline').length,
      under_review: enriched.filter((r) => ['new', 'under_review', 'incomplete_data', 'needs_correction'].includes(String(r.verification_status))).length,
    };
    res.json({ ok: true, summary, captains: enriched });
  });

  app.get('/api/admin/merchants/overview', requireAuth, requirePermission('merchants.verify', 'orders.view'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT m.id, m.business_name_ar, m.business_name_en, m.merchant_type, m.branch_name, m.zone_name,
                m.phone, m.verification_status, m.is_open_now, m.commission_rate, m.working_hours, m.image_url,
                (SELECT COUNT(*) FROM orders o WHERE o.merchant_id = m.id AND o.status NOT IN ('delivered','cancelled','refunded')) as active_orders_count,
                (SELECT COUNT(*) FROM orders o WHERE o.merchant_id = m.id AND o.status = 'pending_merchant') as new_orders_count,
                (SELECT COUNT(*) FROM orders o WHERE o.merchant_id = m.id AND o.status IN ('pending_merchant','awaiting_quote','preparing')) as preparing_count,
                (SELECT COUNT(*) FROM admin_alerts a
                 JOIN orders o ON o.id = a.order_id
                 WHERE o.merchant_id = m.id AND a.status IN ('open','escalated')) as delayed_alerts_count,
                (SELECT ROUND(AVG(r.rating), 1) FROM store_reviews r WHERE r.merchant_id = m.id AND r.status = 'visible') as rating_avg,
                (SELECT COUNT(*) FROM store_reviews r WHERE r.merchant_id = m.id AND r.status = 'visible') as rating_count
         FROM merchants m
         ORDER BY m.is_open_now DESC, active_orders_count DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const enriched = rows.map((r) => ({
      ...r,
      verification_status: String(r.verification_status || ''),
      is_open_now: Number(r.is_open_now) === 1,
      active_orders_count: Number(r.active_orders_count || 0),
      new_orders_count: Number(r.new_orders_count || 0),
      preparing_count: Number(r.preparing_count || 0),
      delayed_alerts_count: Number(r.delayed_alerts_count || 0),
      has_delay: Number(r.delayed_alerts_count || 0) > 0,
      rating_avg: r.rating_avg !== null && r.rating_avg !== undefined ? Number(r.rating_avg) : 4.8,
      rating_count: Number(r.rating_count || 0),
    }));

    const summary = {
      total: enriched.length,
      open_now: enriched.filter((r) => r.is_open_now && r.verification_status === 'approved').length,
      delayed: enriched.filter((r) => r.has_delay).length,
      closed: enriched.filter((r) => !r.is_open_now).length,
      pending_verification: enriched.filter((r) => r.verification_status === 'pending').length,
    };
    res.json({ ok: true, summary, merchants: enriched });
  });

  // 8. Support Overview + Sensitive Escalation
  app.get('/api/admin/support/overview', requireAuth, requirePermission('complaints.resolve', 'support.manage', 'chat.view'), (_req, res) => {
    const complaints = db.prepare('SELECT * FROM complaints ORDER BY created_at DESC LIMIT 100').all();
    const tickets = db
      .prepare(
        `SELECT t.*,
                (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) as messages_count,
                (SELECT m.message_text FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) as last_message_text
         FROM support_tickets t
         ORDER BY t.last_message_at DESC, t.created_at DESC LIMIT 100`
      )
      .all();
    const activeOrderChats = db
      .prepare(
        `SELECT o.id, o.order_number, o.customer_name, o.merchant_name, o.captain_name, o.status,
                (SELECT COUNT(*) FROM order_chat_messages m WHERE m.order_id = o.id) as messages_count,
                (SELECT m.message_text FROM order_chat_messages m WHERE m.order_id = o.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) as last_message_text
         FROM orders o
         WHERE EXISTS (SELECT 1 FROM order_chat_messages m WHERE m.order_id = o.id)
         ORDER BY o.created_at DESC LIMIT 60`
      )
      .all();
    res.json({ ok: true, complaints, tickets, active_order_chats: activeOrderChats });
  });

  app.post('/api/admin/support/complaints/:id/escalate', requireAuth, requirePermission('complaints.resolve', 'alerts.escalate'), (req, res) => {
    const auth = req.auth!;
    const id = String(req.params.id);
    const { target_role, reason } = req.body as { target_role?: 'operations_manager' | 'super_admin'; reason?: string };
    const complaint = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!complaint) return res.status(404).json({ error: 'الشكوى غير موجودة' });

    const nextTarget = target_role === 'operations_manager' ? 'operations_manager' : 'super_admin';
    const note = reason?.trim() || 'تصعيد من موظف الدعم الفني';
    db.prepare("UPDATE complaints SET status = 'escalated', resolution_notes = ? WHERE id = ?").run(note, id);

    const { alert } = createOrUpdateAdminAlert(
      {
        alertType: 'support_escalated',
        severity: 'urgent',
        targetRole: nextTarget,
        entityType: 'complaints',
        entityId: id,
        titleAr: `شكوى مُصعّدة #${String(complaint.ticket_number || id)}`,
        bodyAr: `صعّد ${auth.fullName} الشكوى إلى ${nextTarget === 'operations_manager' ? 'المدير التشغيلي' : 'السوبر أدمن'}: ${note}`,
        dedupeKey: `complaint_escalated:${id}:${Date.now()}`,
        metadata: { complaint_id: id, escalated_by: auth.fullName },
      },
      deps
    );

    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'COMPLAINT_ESCALATED',
      entity_type: 'complaints',
      entity_id: id,
      reason: note,
      details: `تصعيد الشكوى #${String(complaint.ticket_number || id)} إلى ${nextTarget}`,
    });
    res.json({ ok: true, alert });
  });

  // 9. Unified Role-Scoped Search (orders, customers, captains, merchants)
  app.get('/api/admin/search', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req, res) => {
    const auth = req.auth!;
    const q = String(req.query.q || '').trim();
    if (!q) {
      return res.json({ ok: true, orders: [], customers: [], captains: [], merchants: [] });
    }
    const like = `%${q}%`;
    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');

    const orders =
      isSuper || hasAuthPermission(auth, 'orders.view', 'orders.reassign', 'ledger.view')
        ? db
            .prepare(
              `SELECT id, order_number, customer_name, customer_phone, merchant_name, captain_name, status, total_amount, created_at
               FROM orders
               WHERE order_number LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR merchant_name LIKE ? OR COALESCE(captain_name,'') LIKE ?
               ORDER BY created_at DESC LIMIT 25`
            )
            .all(like, like, like, like, like)
        : [];

    const customers =
      isSuper || hasAuthPermission(auth, 'customers.view', 'complaints.resolve', 'orders.view')
        ? db
            .prepare(
              `SELECT id, full_name, phone, email, status
               FROM customers
               WHERE full_name LIKE ? OR COALESCE(phone,'') LIKE ? OR COALESCE(email,'') LIKE ?
               LIMIT 20`
            )
            .all(like, like, like)
        : [];

    const captains =
      isSuper || hasAuthPermission(auth, 'captains.monitor', 'captains.review', 'orders.view')
        ? db
            .prepare(
              `SELECT id, full_name, phone, zone_name, vehicle_type, availability_status, verification_status
               FROM captains
               WHERE full_name LIKE ? OR phone LIKE ? OR zone_name LIKE ?
               LIMIT 20`
            )
            .all(like, like, like)
        : [];

    const merchants =
      isSuper || hasAuthPermission(auth, 'merchants.verify', 'orders.view', 'complaints.resolve')
        ? db
            .prepare(
              `SELECT id, business_name_ar, phone, zone_name, merchant_type, verification_status, is_open_now
               FROM merchants
               WHERE business_name_ar LIKE ? OR phone LIKE ? OR zone_name LIKE ?
               LIMIT 20`
            )
            .all(like, like, like)
        : [];

    res.json({ ok: true, orders, customers, captains, merchants });
  });

  // 10. Operational & Financial Reports + Excel Export (.xlsx)
  app.get('/api/admin/reports/summary', requireAuth, requirePermission('reports.view', 'ledger.view', 'orders.view'), (req, res) => {
    const auth = req.auth!;
    const canOps = hasAuthPermission(auth, 'orders.view', 'captains.monitor', 'merchants.verify');
    const canFinance = hasAuthPermission(auth, 'ledger.view', 'reports.export', 'settlements.approve');
    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');

    const byStatus = db
      .prepare('SELECT status, COUNT(*) as count, COALESCE(SUM(total_amount),0) as gmv FROM orders GROUP BY status')
      .all() as Array<{ status: string; count: number; gmv: number }>;

    const topCaptains = canOps || isSuper
      ? db
          .prepare('SELECT id, full_name, completed_count, rating_avg, acceptance_rate FROM captains ORDER BY completed_count DESC LIMIT 10')
          .all()
      : [];

    const topMerchants = canOps || isSuper
      ? db
          .prepare('SELECT id, business_name_ar, orders_count, commission_rate, is_open_now FROM merchants ORDER BY orders_count DESC LIMIT 10')
          .all()
      : [];

    const financeBreakdown = canFinance || isSuper
      ? db
          .prepare(
            `SELECT account_type, COALESCE(SUM(debit),0) as total_debit, COALESCE(SUM(credit),0) as total_credit
             FROM ledger_entries GROUP BY account_type`
          )
          .all()
      : [];

    res.json({
      ok: true,
      orders_by_status: byStatus.map((row) => ({
        status: row.status,
        count: row.count,
        ...(canFinance || isSuper ? { gmv: Number(row.gmv.toFixed(2)) } : {}),
      })),
      top_captains: topCaptains,
      top_merchants: topMerchants,
      finance_breakdown: financeBreakdown,
    });
  });

  const signReportDownloadToken = (payload: {
    rt: 'finance' | 'operations';
    fn: string;
    role: string;
    exp: number;
  }): string => {
    const secret = validateAuthConfiguration().accessSecret;
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', secret)
      .update(`otlobha_report_dl_v1:${encoded}`)
      .digest('base64url');
    return `${encoded}.${sig}`;
  };

  const verifyReportDownloadToken = (
    rawToken: string
  ): { rt: 'finance' | 'operations'; fn: string; role: string; exp: number } | null => {
    const parts = rawToken.trim().split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;
    try {
      const secret = validateAuthConfiguration().accessSecret;
      const expected = crypto
        .createHmac('sha256', secret)
        .update(`otlobha_report_dl_v1:${encoded}`)
        .digest('base64url');
      const a = Buffer.from(sig, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
        rt?: unknown;
        fn?: unknown;
        role?: unknown;
        exp?: unknown;
      };
      if (parsed.rt !== 'finance' && parsed.rt !== 'operations') return null;
      if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
      return {
        rt: parsed.rt,
        fn: typeof parsed.fn === 'string' && parsed.fn.trim() ? parsed.fn.trim() : 'Admin',
        role: typeof parsed.role === 'string' && parsed.role.trim() ? parsed.role.trim() : 'admin',
        exp: parsed.exp,
      };
    } catch {
      return null;
    }
  };

  app.post(
    '/api/admin/reports/export-link',
    requireAuth,
    requirePermission('reports.export', 'ledger.view', 'reports.view'),
    (req, res) => {
      const auth = req.auth!;
      const rawType = String(req.body?.type || req.query.type || 'finance').trim();
      const reportType: 'finance' | 'operations' = rawType === 'operations' ? 'operations' : 'finance';
      const canFinance = hasAuthPermission(auth, 'ledger.view', 'reports.export', 'settlements.approve');
      const canOps = hasAuthPermission(auth, 'orders.view', 'reports.view');

      if (reportType === 'finance' && !canFinance) {
        return res.status(403).json({ error: 'صلاحيات دورك لا تسمح بتصدير التقارير المالية' });
      }
      if (reportType === 'operations' && !canOps) {
        return res.status(403).json({ error: 'صلاحيات دورك لا تسمح بتصدير تقارير التشغيل' });
      }

      const dateStamp = new Date().toISOString().slice(0, 10);
      const filename =
        reportType === 'operations'
          ? `تقرير_التشغيل_اطلبها_${dateStamp}.xlsx`
          : `التقرير_المالي_اطلبها_${dateStamp}.xlsx`;
      const token = signReportDownloadToken({
        rt: reportType,
        fn: auth.fullName,
        role: auth.role,
        exp: Date.now() + 10 * 60 * 1000,
      });

      return res.json({
        ok: true,
        report_type: reportType,
        filename,
        token,
        download_path: `/api/admin/reports/export.xlsx?type=${encodeURIComponent(reportType)}&dl_token=${encodeURIComponent(token)}`,
      });
    }
  );

  app.get('/api/admin/reports/export.xlsx', (req, res) => {
    const rawType = String(req.query.type || 'finance').trim();
    const reportType: 'finance' | 'operations' = rawType === 'operations' ? 'operations' : 'finance';
    const dlToken = String(req.query.dl_token || '').trim();

    let actorName = '';
    let actorRole = '';

    const auth = optionalAuth(req);
    if (auth) {
      if (isAiOfficeOperator(auth)) {
        return res.status(403).json({ error: 'حساب فريق AI لا يمكنه تصدير التقارير' });
      }
      const hasAnyExportPerm = hasAuthPermission(auth, 'reports.export', 'ledger.view', 'reports.view');
      if (!hasAnyExportPerm) {
        return res.status(403).json({ error: 'صلاحيات دورك لا تسمح بتصدير التقارير' });
      }
      const canFinance = hasAuthPermission(auth, 'ledger.view', 'reports.export', 'settlements.approve');
      const canOps = hasAuthPermission(auth, 'orders.view', 'reports.view');
      if (reportType === 'finance' && !canFinance) {
        return res.status(403).json({ error: 'صلاحيات دورك لا تسمح بتصدير التقارير المالية' });
      }
      if (reportType === 'operations' && !canOps) {
        return res.status(403).json({ error: 'صلاحيات دورك لا تسمح بتصدير تقارير التشغيل' });
      }
      actorName = auth.fullName;
      actorRole = auth.role;
    } else if (dlToken) {
      const ticket = verifyReportDownloadToken(dlToken);
      if (!ticket || ticket.rt !== reportType) {
        return res.status(401).json({ error: 'رابط تحميل التقرير منتهي الصلاحية أو غير صالح، أعد المحاولة من التطبيق' });
      }
      actorName = ticket.fn;
      actorRole = ticket.role;
    } else {
      return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
    }

    const fmtDateTimeAr = (raw: unknown): string => {
      const str = String(raw ?? '').trim();
      if (!str) return '-';
      const parsed = new Date(str.includes('T') ? str : `${str.replace(' ', 'T')}Z`);
      if (Number.isNaN(parsed.getTime())) return str;
      try {
        return new Intl.DateTimeFormat('ar-EG', {
          timeZone: 'Africa/Cairo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        }).format(parsed);
      } catch {
        return str;
      }
    };

    const numVal = (v: unknown): number => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
    };

    const orderStatusAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        pending: 'قيد الانتظار',
        new: 'طلب جديد',
        placed: 'تم الطلب',
        confirmed: 'مؤكد',
        accepted: 'تم القبول',
        assigned: 'تم تعيين كابتن',
        preparing: 'جاري التجهيز',
        ready: 'جاهز للاستلام',
        ready_for_pickup: 'جاهز للاستلام',
        picked_up: 'تم الاستلام من المتجر',
        on_the_way: 'في الطريق للعميل',
        out_for_delivery: 'في الطريق للعميل',
        arrived: 'وصل الكابتن',
        delivered: 'تم التسليم',
        completed: 'مكتمل',
        cancelled: 'ملغي',
        canceled: 'ملغي',
        rejected: 'مرفوض',
        failed: 'فشل التوصيل',
        refunded: 'مسترد',
      };
      return map[s] || (s ? s : 'غير محدد');
    };

    const paymentMethodAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        cash: 'كاش عند الاستلام',
        cod: 'كاش عند الاستلام',
        instapay: 'إنستا باي',
        vodafone_cash: 'فودافون كاش',
        wallet: 'المحفظة',
        card: 'بطاقة بنكية',
        bank_transfer: 'تحويل بنكي',
        online: 'دفع إلكتروني',
      };
      return map[s] || (s || 'كاش عند الاستلام');
    };

    const merchantTypeAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        supermarket: 'سوبر ماركت',
        grocery: 'بقالة',
        restaurant: 'مطعم',
        pharmacy: 'صيدلية',
        bakery: 'مخبز وحلويات',
        produce: 'خضار وفاكهة',
        meat: 'لحوم ودواجن',
        fish: 'أسماك',
        detergents: 'منظفات',
        electronics: 'إلكترونيات',
        clothing: 'ملابس',
        perfumes: 'عطور',
        general: 'متجر عام',
      };
      return map[s] || (s || 'متجر');
    };

    const accountTypeAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        asset: 'أصول',
        assets: 'أصول',
        liability: 'التزامات',
        liabilities: 'التزامات',
        revenue: 'إيرادات',
        income: 'إيرادات',
        expense: 'مصروفات',
        expenses: 'مصروفات',
        equity: 'حقوق ملكية',
        commission: 'عمولات',
        wallet: 'محافظ',
        cash: 'نقدية',
        settlement: 'تسويات',
      };
      return map[s] || (s || 'حساب');
    };

    const refTypeAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        order: 'طلب توصيل',
        orders: 'طلب توصيل',
        settlement: 'تسوية مستحقات',
        wallet_adjust: 'تسوية يدوية للمحفظة',
        wallet_topup: 'شحن محفظة',
        wallet_recharge: 'شحن محفظة',
        trip: 'رحلة توصيل ركاب',
        ride: 'رحلة توصيل ركاب',
        parcel: 'شحنة / طرد',
        commission: 'عمولة منصة',
        refund: 'استرداد',
        manual: 'قيد يدوي',
      };
      return map[s] || (s || 'مرجع');
    };

    const beneficiaryTypeAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        captain: 'كابتن / طيار',
        driver: 'كابتن / طيار',
        merchant: 'تاجر / متجر',
        store: 'تاجر / متجر',
        platform: 'المنصة',
        customer: 'عميل',
      };
      return map[s] || (s || 'مستفيد');
    };

    const settlementStatusAr = (raw: unknown): string => {
      const s = String(raw ?? '').trim().toLowerCase();
      const map: Record<string, string> = {
        requested: 'قيد المراجعة',
        pending: 'قيد المراجعة',
        approved: 'معتمد للصرف',
        paid: 'تم الصرف',
        rejected: 'مرفوض',
        cancelled: 'ملغي',
      };
      return map[s] || (s || 'قيد المراجعة');
    };

    const buildArabicSheet = (
      headers: string[],
      rows: Array<Array<string | number>>,
      colWidths: number[]
    ): XLSX.WorkSheet => {
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws['!cols'] = colWidths.map((wch) => ({ wch }));
      (ws as Record<string, unknown>)['!views'] = [{ rightToLeft: true }];
      return ws;
    };

    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    const exportedAtAr = fmtDateTimeAr(new Date().toISOString());

    if (reportType === 'operations') {
      const orders = db
        .prepare(
          `SELECT order_number, customer_name, customer_phone, merchant_name, merchant_type,
                  captain_name, zone_name, status, payment_method, subtotal, delivery_fee,
                  discount_amount, total_amount, created_at
           FROM orders
           ORDER BY created_at DESC
           LIMIT 500`
        )
        .all() as Array<Record<string, unknown>>;

      const statusCounts = new Map<string, { count: number; total: number }>();
      let totalGmv = 0;
      let totalDeliveryFees = 0;
      let deliveredCount = 0;
      let cancelledCount = 0;

      for (const o of orders) {
        const stRaw = String(o.status ?? '').trim().toLowerCase();
        const stLabel = orderStatusAr(stRaw);
        const amt = numVal(o.total_amount);
        const fee = numVal(o.delivery_fee);
        totalGmv += amt;
        totalDeliveryFees += fee;
        if (stRaw === 'delivered' || stRaw === 'completed') deliveredCount += 1;
        if (stRaw === 'cancelled' || stRaw === 'canceled' || stRaw === 'rejected') cancelledCount += 1;
        const cur = statusCounts.get(stLabel) || { count: 0, total: 0 };
        cur.count += 1;
        cur.total += amt;
        statusCounts.set(stLabel, cur);
      }

      const summaryRows: Array<Array<string | number>> = [
        ['اسم التقرير', 'تقرير التشغيل الشامل - منصة اطلبها'],
        ['تاريخ ووقت التصدير', exportedAtAr],
        ['تم التصدير بواسطة', actorName],
        ['إجمالي عدد الطلبات بالتقرير', orders.length],
        ['الطلبات المكتملة / المسلمة', deliveredCount],
        ['الطلبات الملغاة / المرفوضة', cancelledCount],
        ['الطلبات الجارية', Math.max(0, orders.length - deliveredCount - cancelledCount)],
        ['إجمالي قيمة الطلبات (ج.م)', numVal(totalGmv)],
        ['إجمالي رسوم التوصيل (ج.م)', numVal(totalDeliveryFees)],
        ['', ''],
        ['توزيع الطلبات حسب الحالة', 'العدد / الإجمالي (ج.م)'],
        ...Array.from(statusCounts.entries()).map(([label, stat]) => [
          label,
          `${stat.count} طلب — ${numVal(stat.total)} ج.م`,
        ]),
      ];

      const summarySheet = buildArabicSheet(['البند', 'القيمة'], summaryRows, [32, 42]);
      XLSX.utils.book_append_sheet(wb, summarySheet, 'ملخص التشغيل');

      const orderRows = orders.map((o) => [
        String(o.order_number ?? '-'),
        String(o.customer_name ?? '-'),
        String(o.customer_phone ?? '-'),
        String(o.merchant_name ?? '-'),
        merchantTypeAr(o.merchant_type),
        String(o.captain_name ?? '').trim() || 'غير معين',
        String(o.zone_name ?? '-'),
        orderStatusAr(o.status),
        paymentMethodAr(o.payment_method),
        numVal(o.subtotal),
        numVal(o.delivery_fee),
        numVal(o.discount_amount),
        numVal(o.total_amount),
        fmtDateTimeAr(o.created_at),
      ]);

      const opsSheet = buildArabicSheet(
        [
          'رقم الطلب',
          'اسم العميل',
          'هاتف العميل',
          'اسم المتجر',
          'نوع النشاط',
          'الكابتن',
          'المنطقة',
          'حالة الطلب',
          'طريقة الدفع',
          'قيمة الطلب (ج.م)',
          'رسوم التوصيل (ج.م)',
          'الخصم (ج.م)',
          'الإجمالي (ج.م)',
          'تاريخ الطلب',
        ],
        orderRows,
        [18, 22, 16, 24, 16, 20, 16, 18, 18, 16, 16, 14, 16, 22]
      );
      XLSX.utils.book_append_sheet(wb, opsSheet, 'الطلبات');
    } else {
      const ledger = db
        .prepare(
          `SELECT id, account_code, account_type, debit, credit, reference_type, reference_id, description_ar, created_at
           FROM ledger_entries
           ORDER BY created_at DESC
           LIMIT 500`
        )
        .all() as Array<Record<string, unknown>>;
      const settlements = db
        .prepare(
          `SELECT id, beneficiary_name, beneficiary_type, gross_earnings, deducted_commissions, net_payout, payout_method, status, created_at
           FROM settlements
           ORDER BY created_at DESC
           LIMIT 300`
        )
        .all() as Array<Record<string, unknown>>;

      let totalDebit = 0;
      let totalCredit = 0;
      const byAccountType = new Map<string, { debit: number; credit: number }>();
      for (const row of ledger) {
        const d = numVal(row.debit);
        const c = numVal(row.credit);
        totalDebit += d;
        totalCredit += c;
        const label = accountTypeAr(row.account_type);
        const cur = byAccountType.get(label) || { debit: 0, credit: 0 };
        cur.debit += d;
        cur.credit += c;
        byAccountType.set(label, cur);
      }

      let totalGross = 0;
      let totalCommissions = 0;
      let totalNetPayout = 0;
      let paidSettlements = 0;
      for (const s of settlements) {
        totalGross += numVal(s.gross_earnings);
        totalCommissions += numVal(s.deducted_commissions);
        totalNetPayout += numVal(s.net_payout);
        if (String(s.status ?? '').trim().toLowerCase() === 'paid') paidSettlements += 1;
      }

      const diff = numVal(Math.abs(totalDebit - totalCredit));
      const financeSummaryRows: Array<Array<string | number>> = [
        ['اسم التقرير', 'التقرير المالي الشامل - منصة اطلبها'],
        ['تاريخ ووقت التصدير', exportedAtAr],
        ['تم التصدير بواسطة', actorName],
        ['عدد القيود المحاسبية بالتقرير', ledger.length],
        ['إجمالي المدين (ج.م)', numVal(totalDebit)],
        ['إجمالي الدائن (ج.م)', numVal(totalCredit)],
        ['حالة توازن الدفتر', diff <= 0.01 ? 'متوازن' : `يوجد فرق (${diff} ج.م)`],
        ['عدد التسويات بالتقرير', settlements.length],
        ['التسويات المصروفة', paidSettlements],
        ['إجمالي الأرباح قبل العمولة (ج.م)', numVal(totalGross)],
        ['إجمالي العمولات المخصومة (ج.م)', numVal(totalCommissions)],
        ['إجمالي صافي المستحقات (ج.م)', numVal(totalNetPayout)],
        ['', ''],
        ['ملخص الحسابات المحاسبية', 'المدين / الدائن (ج.م)'],
        ...Array.from(byAccountType.entries()).map(([label, vals]) => [
          label,
          `مدين: ${numVal(vals.debit)} ج.م | دائن: ${numVal(vals.credit)} ج.م`,
        ]),
      ];

      const summarySheet = buildArabicSheet(['البند', 'القيمة'], financeSummaryRows, [34, 46]);
      XLSX.utils.book_append_sheet(wb, summarySheet, 'الملخص المالي');

      const ledgerRows = ledger.map((l) => [
        String(l.id ?? '-'),
        String(l.account_code ?? '-'),
        accountTypeAr(l.account_type),
        numVal(l.debit),
        numVal(l.credit),
        refTypeAr(l.reference_type),
        String(l.reference_id ?? '-'),
        String(l.description_ar ?? '-'),
        fmtDateTimeAr(l.created_at),
      ]);

      const ledgerSheet = buildArabicSheet(
        [
          'رقم القيد',
          'كود الحساب',
          'نوع الحساب',
          'المدين (ج.م)',
          'الدائن (ج.م)',
          'نوع المرجع',
          'رقم المرجع',
          'البيان',
          'التاريخ والوقت',
        ],
        ledgerRows,
        [20, 16, 16, 15, 15, 20, 20, 38, 22]
      );

      const settlementRows = settlements.map((s) => [
        String(s.id ?? '-'),
        String(s.beneficiary_name ?? '-'),
        beneficiaryTypeAr(s.beneficiary_type),
        numVal(s.gross_earnings),
        numVal(s.deducted_commissions),
        numVal(s.net_payout),
        paymentMethodAr(s.payout_method),
        settlementStatusAr(s.status),
        fmtDateTimeAr(s.created_at),
      ]);

      const settlementsSheet = buildArabicSheet(
        [
          'رقم التسوية',
          'اسم المستفيد',
          'نوع المستفيد',
          'إجمالي الأرباح (ج.م)',
          'العمولات المخصومة (ج.م)',
          'صافي المستحق (ج.م)',
          'طريقة الصرف',
          'الحالة',
          'التاريخ والوقت',
        ],
        settlementRows,
        [20, 24, 16, 18, 20, 18, 18, 16, 22]
      );

      XLSX.utils.book_append_sheet(wb, ledgerSheet, 'دفتر القيود المحاسبية');
      XLSX.utils.book_append_sheet(wb, settlementsSheet, 'التسويات والمستحقات');
    }

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    recordAuditLog({
      actor_name: actorName,
      actor_role: actorRole,
      action: 'ADMIN_REPORT_EXPORTED',
      entity_type: 'reports',
      entity_id: reportType,
      details: `تصدير تقرير Excel عربي (${reportType === 'operations' ? 'التشغيل' : 'المالي'}) بواسطة ${actorName}`,
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    const asciiFilename = `otlobha_${reportType}_report_${dateStamp}.xlsx`;
    const arabicFilename =
      reportType === 'operations'
        ? `تقرير_التشغيل_اطلبها_${dateStamp}.xlsx`
        : `التقرير_المالي_اطلبها_${dateStamp}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(arabicFilename)}`
    );
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  });

  // 11. Super Admin Activity Logs & System Settings
  app.get('/api/admin/activity', requireAuth, requireRole('super_admin', 'operations_manager', 'ai_office_manager'), (req, res) => {
    const actor = String(req.query.actor || '').trim();
    const role = String(req.query.role || '').trim();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (actor) {
      clauses.push('actor_name LIKE ?');
      params.push(`%${actor}%`);
    }
    if (role && role !== 'all') {
      clauses.push('actor_role = ?');
      params.push(role);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const logs = db.prepare(`SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC LIMIT 150`).all(...params);
    res.json({ ok: true, logs });
  });

  app.get('/api/admin/system/settings', requireAuth, requireRole('super_admin'), (_req, res) => {
    const services = listAllServicesOrdered();
    const dispatchConfig = db.prepare("SELECT * FROM dispatch_config WHERE id = 'default'").get();
    const alertSettings = getAdminAlertSettings();
    res.json({ ok: true, services, dispatch_config: dispatchConfig, alert_settings: alertSettings });
  });

  // 12. Super Admin Operational Tasks & Staff Assignment (with FCM push & full audit trail)
  const TASK_TYPE_ROLES: Record<string, string[]> = {
    orders: ['operations_manager', 'super_admin'],
    fleet: ['operations_manager', 'super_admin'],
    merchants: ['operations_manager', 'super_admin'],
    support: ['customer_support', 'super_admin'],
    complaints: ['customer_support', 'super_admin'],
    finance: ['finance_manager', 'super_admin'],
    settlements: ['finance_manager', 'super_admin'],
    general: ['super_admin', 'operations_manager', 'customer_support', 'finance_manager'],
  };

  const TASK_TYPE_SERVICES: Record<string, string[]> = {
    orders: ['merchants_orders', 'rides', 'parcels'],
    fleet: ['captains', 'rides'],
    merchants: ['merchants_orders', 'merchant_requests', 'merchant_products', 'central_catalog'],
    support: ['support_center', 'auto_chat_messages', 'store_reviews'],
    complaints: ['support_center', 'roles_complaints'],
    finance: ['finance_ledger', 'pricing_finance'],
    settlements: ['finance_ledger'],
    general: [],
  };

  function isAdminEligibleForTaskType(
    roleCode: string,
    customPermsJson: string | null | undefined,
    taskType: string
  ): boolean {
    const allowedRoles = TASK_TYPE_ROLES[taskType] || TASK_TYPE_ROLES.general;
    if (allowedRoles.includes(roleCode)) return true;
    const neededSvcs = TASK_TYPE_SERVICES[taskType] || [];
    if (neededSvcs.length === 0) return true;
    let customPerms: string[] = [];
    if (customPermsJson) {
      try {
        const parsed = JSON.parse(customPermsJson);
        if (Array.isArray(parsed)) customPerms = parsed.map(String);
      } catch {
        customPerms = [];
      }
    }
    if (customPerms.length === 0) return false;
    const delegated = extractDelegatedServices(roleCode, customPerms);
    return neededSvcs.some((s) => delegated.includes(s));
  }

  app.get('/api/admin/tasks/assignees', requireAuth, requireRole('super_admin'), (req, res) => {
    const taskType = String(req.query.task_type || 'general').trim().toLowerCase();
    const allowedRoles = TASK_TYPE_ROLES[taskType] || TASK_TYPE_ROLES.general;
    const rows = db
      .prepare(
        `SELECT a.id, a.full_name, a.email, a.role_code, a.custom_permissions_json, a.is_active,
                (SELECT COUNT(*) FROM push_device_tokens t
                 WHERE t.user_id = a.id AND t.user_role = 'admin' AND t.is_active = 1) as push_devices_count,
                (SELECT COUNT(*) FROM admin_tasks tk
                 WHERE tk.assigned_to_id = a.id AND tk.status IN ('new','in_progress','delayed')) as open_tasks_count
         FROM admin_users a
         WHERE a.is_active = 1
         ORDER BY a.role_code ASC, a.full_name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const eligible = rows.filter((r) =>
      isAdminEligibleForTaskType(
        String(r.role_code),
        r.custom_permissions_json ? String(r.custom_permissions_json) : null,
        taskType
      )
    );

    res.json({
      ok: true,
      task_type: taskType,
      allowed_roles: allowedRoles,
      assignees: eligible.map((r) => ({
        id: String(r.id),
        full_name: String(r.full_name),
        email: String(r.email),
        role_code: String(r.role_code),
        is_active: Number(r.is_active) === 1,
        role_name_ar:
          ADMIN_RBAC_ROLE_DEFINITIONS[String(r.role_code) as keyof typeof ADMIN_RBAC_ROLE_DEFINITIONS]?.name_ar ||
          String(r.role_code),
        push_devices_count: Number(r.push_devices_count || 0),
        open_tasks_count: Number(r.open_tasks_count || 0),
      })),
    });
  });

  app.get('/api/admin/tasks', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req, res) => {
    const auth = req.auth!;
    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const taskType = String(req.query.task_type || 'all').trim().toLowerCase();
    const assignedToId = String(req.query.assigned_to_id || '').trim();
    const onlyMine = req.query.mine === '1' || req.query.mine === 'true';

    // Auto-mark overdue tasks before listing
    db.prepare(
      `UPDATE admin_tasks
       SET status = 'delayed', updated_at = datetime('now')
       WHERE status IN ('new', 'in_progress')
         AND due_at IS NOT NULL
         AND datetime(due_at) < datetime('now')`
    ).run();

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!isSuper || onlyMine) {
      clauses.push('(assigned_to_id = ? OR assigned_by_id = ?)');
      params.push(auth.id, auth.id);
    } else if (assignedToId) {
      clauses.push('assigned_to_id = ?');
      params.push(assignedToId);
    }

    if (status && status !== 'all') {
      if (status === 'active') {
        clauses.push("status IN ('new', 'in_progress', 'delayed')");
      } else if (['new', 'in_progress', 'completed', 'delayed'].includes(status)) {
        clauses.push('status = ?');
        params.push(status);
      }
    }

    if (taskType && taskType !== 'all' && TASK_TYPE_ROLES[taskType]) {
      clauses.push('task_type = ?');
      params.push(taskType);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const tasks = db
      .prepare(
        `SELECT * FROM admin_tasks
         ${whereSql}
         ORDER BY
           CASE status WHEN 'delayed' THEN 1 WHEN 'new' THEN 2 WHEN 'in_progress' THEN 3 ELSE 4 END,
           CASE priority WHEN 'urgent' THEN 1 WHEN 'important' THEN 2 ELSE 3 END,
           created_at DESC
         LIMIT 150`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const summary = {
      total: tasks.length,
      new_count: tasks.filter((t) => t.status === 'new').length,
      in_progress_count: tasks.filter((t) => t.status === 'in_progress').length,
      delayed_count: tasks.filter((t) => t.status === 'delayed').length,
      completed_count: tasks.filter((t) => t.status === 'completed').length,
    };

    res.json({ ok: true, summary, tasks });
  });

  app.get('/api/admin/tasks/:id', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req, res) => {
    const auth = req.auth!;
    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');
    const taskId = String(req.params.id);
    const task = db.prepare('SELECT * FROM admin_tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    if (!task) {
      return res.status(404).json({ error: 'المهمة غير موجودة' });
    }
    if (!isSuper && String(task.assigned_to_id) !== auth.id && String(task.assigned_by_id) !== auth.id) {
      return res.status(403).json({ error: 'ليس لديك صلاحية للاطلاع على هذه المهمة' });
    }
    const events = db
      .prepare('SELECT * FROM admin_task_events WHERE task_id = ? ORDER BY created_at ASC')
      .all(taskId);
    res.json({ ok: true, task, events });
  });

  app.post('/api/admin/tasks', requireAuth, requireRole('super_admin', ...AI_OFFICE_ROLES), async (req, res) => {
    const auth = req.auth!;
    const scope = 'admin_task_create';
    if (sendIdemReplay(req, res, scope, auth.id)) return;

    const {
      title_ar,
      description_ar,
      task_type,
      priority,
      assigned_to_id,
      related_order_id,
      related_alert_id,
      due_in_minutes,
      due_at,
      dedupe_key,
    } = req.body as Record<string, unknown>;

    const cleanTitle = String(title_ar || '').trim();
    const cleanDesc = String(description_ar || '').trim();
    if (!cleanTitle || cleanTitle.length < 3) {
      return res.status(400).json({ error: 'عنوان المهمة مطلوب (3 أحرف على الأقل)' });
    }
    if (!cleanDesc || cleanDesc.length < 3) {
      return res.status(400).json({ error: 'تفاصيل التكليف مطلوبة' });
    }

    const cleanType = TASK_TYPE_ROLES[String(task_type || 'general').trim().toLowerCase()]
      ? String(task_type || 'general').trim().toLowerCase()
      : 'general';
    const cleanPriority = ['normal', 'important', 'urgent'].includes(String(priority || 'important'))
      ? String(priority || 'important')
      : 'important';
    const assigneeId = String(assigned_to_id || '').trim();
    if (!assigneeId) {
      return res.status(400).json({ error: 'يرجى تحديد الموظف المسؤول عن تنفيذ المهمة' });
    }

    const assignee = db
      .prepare('SELECT id, full_name, email, role_code, custom_permissions_json, is_active FROM admin_users WHERE id = ?')
      .get(assigneeId) as
      | { id: string; full_name: string; email: string; role_code: string; custom_permissions_json: string | null; is_active: number }
      | undefined;

    if (!assignee || Number(assignee.is_active) !== 1) {
      return res.status(404).json({ error: 'الموظف المحدد غير موجود أو حسابه غير مفعّل' });
    }

    if (!isAdminEligibleForTaskType(assignee.role_code, assignee.custom_permissions_json, cleanType)) {
      return res.status(400).json({
        error: `دور الموظف (${assignee.role_code}) وصلاحياته الموكلة غير مطابقة لنوع المهمة (${cleanType})`,
      });
    }

    const cleanDedupe = dedupe_key
      ? String(dedupe_key).trim().slice(0, 140)
      : `task:${assignee.id}:${cleanType}:${cleanTitle.toLowerCase().slice(0, 60)}:${String(related_order_id || '').trim()}`;

    const existingActive = db
      .prepare(
        `SELECT * FROM admin_tasks
         WHERE (dedupe_key = ? OR dedupe_key LIKE ?) AND status IN ('new', 'in_progress', 'delayed')
         LIMIT 1`
      )
      .get(cleanDedupe, `${cleanDedupe}:%`) as Record<string, unknown> | undefined;

    if (existingActive) {
      return res.status(409).json({
        error: 'يوجد تكليف نشط مطابق بالفعل لهذا الموظف؛ تم منع التكرار',
        existing_task: existingActive,
      });
    }

    let resolvedDueAt: string | null = null;
    if (due_at && !Number.isNaN(Date.parse(String(due_at)))) {
      resolvedDueAt = new Date(String(due_at)).toISOString();
    } else if (due_in_minutes !== undefined && Number(due_in_minutes) > 0) {
      const mins = Math.min(Math.max(Number(due_in_minutes), 5), 60 * 24 * 30);
      resolvedDueAt = new Date(Date.now() + mins * 60_000).toISOString();
    }

    const taskId = uid('tsk');
    const storedDedupe = `${cleanDedupe}:${Date.now()}`;

    db.transaction(() => {
      db.prepare(
        `INSERT INTO admin_tasks (
          id, title_ar, description_ar, task_type, priority, status,
          assigned_to_id, assigned_to_name, assigned_to_role,
          assigned_by_id, assigned_by_name,
          related_order_id, related_alert_id, due_at, dedupe_key
        ) VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        taskId,
        cleanTitle,
        cleanDesc,
        cleanType,
        cleanPriority,
        assignee.id,
        assignee.full_name,
        assignee.role_code,
        auth.id,
        auth.fullName,
        related_order_id ? String(related_order_id).trim() : null,
        related_alert_id ? String(related_alert_id).trim() : null,
        resolvedDueAt,
        storedDedupe
      );

      db.prepare(
        `INSERT INTO admin_task_events (
          id, task_id, event_type, actor_id, actor_name, actor_role, old_status, new_status, note
        ) VALUES (?, ?, 'assigned', ?, ?, ?, NULL, 'new', ?)`
      ).run(
        uid('tev'),
        taskId,
        auth.id,
        auth.fullName,
        auth.role,
        `تم إسناد المهمة إلى ${assignee.full_name}`
      );
    })();

    const createdTask = db.prepare('SELECT * FROM admin_tasks WHERE id = ?').get(taskId) as Record<string, unknown>;

    const pushRes = await createAndSendNotification({
      targetApp: 'admin',
      recipientId: assignee.id,
      category: cleanPriority === 'urgent' ? 'alert' : 'operational',
      channelId: 'otlobha_tasks_channel',
      titleAr: `تكليف جديد من الإدارة: ${cleanTitle}`,
      bodyAr: cleanDesc,
      deepLink: `task:${taskId}`,
      sentBy: auth.fullName,
      audienceCount: 1,
      orderId: related_order_id ? String(related_order_id).trim() : null,
      extraData: {
        task_id: taskId,
        task_type: cleanType,
        priority: cleanPriority,
        assigned_to_id: assignee.id,
      },
    });

    deps.broadcastAdminEvent({
      type: 'admin:task',
      action: 'created',
      task: createdTask,
    });

    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'ADMIN_TASK_ASSIGNED',
      entity_type: 'admin_tasks',
      entity_id: taskId,
      details: `إسناد مهمة "${cleanTitle}" (${cleanType}) إلى ${assignee.full_name} (${assignee.role_code})`,
    });

    const responseBody = {
      ok: true,
      task: createdTask,
      fcm_delivery: pushRes.fcm_delivery,
    };

    const idemKey = extractIdempotencyKey(req);
    if (idemKey) {
      saveIdempotentResponse(idemKey, scope, auth.id, 201, responseBody);
    }

    res.status(201).json(responseBody);
  });

  app.patch('/api/admin/tasks/:id', requireAuth, requireRole(...ALL_ADMIN_ROLES), async (req, res) => {
    const auth = req.auth!;
    const isSuper = auth.role === 'super_admin' || auth.permissions.includes('*');
    const taskId = String(req.params.id);
    const existing = db.prepare('SELECT * FROM admin_tasks WHERE id = ?').get(taskId) as
      | Record<string, unknown>
      | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'المهمة غير موجودة' });
    }
    const isAssignee = String(existing.assigned_to_id) === auth.id;
    if (!isSuper && !isAssignee && !isAiOfficeOperator(auth)) {
      return res.status(403).json({ error: 'لا يمكنك تعديل مهمة مسندة لموظف آخر' });
    }

    const { status, staff_notes, assigned_to_id, due_at } = req.body as Record<string, unknown>;
    const oldStatus = String(existing.status || 'new');
    let nextStatus = oldStatus;
    if (status !== undefined) {
      const candidate = String(status).trim().toLowerCase();
      if (!['new', 'in_progress', 'completed', 'delayed'].includes(candidate)) {
        return res.status(400).json({ error: 'حالة المهمة غير صالحة' });
      }
      nextStatus = candidate;
    }

    let nextAssigneeId = String(existing.assigned_to_id);
    let nextAssigneeName = String(existing.assigned_to_name);
    let nextAssigneeRole = String(existing.assigned_to_role);
    let reassigned = false;

    if (assigned_to_id !== undefined && String(assigned_to_id).trim() !== nextAssigneeId) {
      if (!isSuper) {
        return res.status(403).json({ error: 'إعادة إسناد المهمة متاحة للسوبر أدمن فقط' });
      }
      const nextEmp = db
        .prepare('SELECT id, full_name, role_code, is_active FROM admin_users WHERE id = ?')
        .get(String(assigned_to_id).trim()) as
        | { id: string; full_name: string; role_code: string; is_active: number }
        | undefined;
      if (!nextEmp || Number(nextEmp.is_active) !== 1) {
        return res.status(404).json({ error: 'الموظف المختار لإعادة الإسناد غير متاح' });
      }
      const allowedRoles = TASK_TYPE_ROLES[String(existing.task_type || 'general')] || TASK_TYPE_ROLES.general;
      if (!allowedRoles.includes(nextEmp.role_code)) {
        return res.status(400).json({ error: 'دور الموظف الجديد لا يتطابق مع اختصاص هذه المهمة' });
      }
      nextAssigneeId = nextEmp.id;
      nextAssigneeName = nextEmp.full_name;
      nextAssigneeRole = nextEmp.role_code;
      reassigned = true;
    }

    const cleanNote = staff_notes !== undefined ? String(staff_notes || '').trim().slice(0, 1000) : null;
    const nowIso = new Date().toISOString();
    const acceptedAt =
      nextStatus === 'in_progress' && !existing.accepted_at ? nowIso : existing.accepted_at ? String(existing.accepted_at) : null;
    const completedAt =
      nextStatus === 'completed' ? nowIso : existing.completed_at ? String(existing.completed_at) : null;
    const nextDueAt =
      isSuper && due_at !== undefined && due_at !== null && !Number.isNaN(Date.parse(String(due_at)))
        ? new Date(String(due_at)).toISOString()
        : existing.due_at
        ? String(existing.due_at)
        : null;

    db.transaction(() => {
      db.prepare(
        `UPDATE admin_tasks
         SET status = ?,
             assigned_to_id = ?,
             assigned_to_name = ?,
             assigned_to_role = ?,
             due_at = ?,
             accepted_at = ?,
             completed_at = ?,
             staff_notes = COALESCE(?, staff_notes),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        nextStatus,
        nextAssigneeId,
        nextAssigneeName,
        nextAssigneeRole,
        nextDueAt,
        acceptedAt,
        completedAt,
        cleanNote,
        taskId
      );

      const eventType = reassigned
        ? 'reassigned'
        : nextStatus === 'completed'
        ? 'completed'
        : nextStatus === 'in_progress' && oldStatus === 'new'
        ? 'accepted'
        : 'updated';

      db.prepare(
        `INSERT INTO admin_task_events (
          id, task_id, event_type, actor_id, actor_name, actor_role, old_status, new_status, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uid('tev'),
        taskId,
        eventType,
        auth.id,
        auth.fullName,
        auth.role,
        oldStatus,
        nextStatus,
        reassigned
          ? `إعادة إسناد إلى ${nextAssigneeName}${cleanNote ? ` — ${cleanNote}` : ''}`
          : cleanNote || `تحديث الحالة إلى ${nextStatus}`
      );
    })();

    const updated = db.prepare('SELECT * FROM admin_tasks WHERE id = ?').get(taskId) as Record<string, unknown>;

    if (reassigned) {
      enqueueSystemPushNotification({
        targetApp: 'admin',
        recipientId: nextAssigneeId,
        category: 'operational',
        channelId: 'otlobha_tasks_channel',
        titleAr: `تم إسناد مهمة إليك: ${String(updated.title_ar || '')}`,
        bodyAr: String(updated.description_ar || ''),
        deepLink: `task:${taskId}`,
        sentBy: auth.fullName,
        extraData: { task_id: taskId, task_status: nextStatus },
      });
    } else if (isAssignee && nextStatus !== oldStatus) {
      // Notify Super Admin (task creator) when employee accepts or completes the task
      const statusAr =
        nextStatus === 'completed' ? 'مكتملة' : nextStatus === 'in_progress' ? 'قيد التنفيذ' : nextStatus === 'delayed' ? 'متأخرة' : 'جديدة';
      enqueueSystemPushNotification({
        targetApp: 'admin',
        recipientId: String(existing.assigned_by_id),
        category: 'operational',
        channelId: 'otlobha_tasks_channel',
        titleAr: `تحديث مهمة (${statusAr}): ${String(updated.title_ar || '')}`,
        bodyAr: `${auth.fullName} حدّث حالة المهمة إلى "${statusAr}"${cleanNote ? ` — ${cleanNote}` : ''}`,
        deepLink: `task:${taskId}`,
        sentBy: auth.fullName,
        extraData: { task_id: taskId, task_status: nextStatus },
      });
    }

    deps.broadcastAdminEvent({
      type: 'admin:task',
      action: 'updated',
      task: updated,
    });

    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: reassigned ? 'ADMIN_TASK_REASSIGNED' : 'ADMIN_TASK_UPDATED',
      entity_type: 'admin_tasks',
      entity_id: taskId,
      details: `المهمة "${String(updated.title_ar || '')}": ${oldStatus} -> ${nextStatus}${reassigned ? ` (إسناد جديد: ${nextAssigneeName})` : ''}${cleanNote ? ` | ملاحظة: ${cleanNote}` : ''}`,
    });

    res.json({ ok: true, task: updated });
  });
}

function sendIdemReplay(req: Request, res: Response, scope: string, actorId: string): boolean {
  const key = extractIdempotencyKey(req);
  if (!key) return false;
  const replay = readIdempotentReplay(key, scope, actorId);
  if (!replay) return false;
  res.setHeader('X-Idempotency-Replayed', 'true');
  res.status(replay.statusCode).json(replay.body);
  return true;
}
