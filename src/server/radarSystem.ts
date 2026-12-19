import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import { db, uid } from './db.ts';
import { ALL_ADMIN_ROLES, requireAuth, requireRole, type AuthContext } from './auth.ts';
import type { RewardsPushDispatcher } from './rewardsSystem.ts';

/**
 * «رادار اطلبها – تحدي المفتاح»
 * When a captain passes near an eligible customer, the customer gets one
 * challenge per Egypt-local day: does the captain have an order right now?
 * Defaults (admin-editable): 10 challenges/month, 3 of them key-eligible,
 * mixed in random order the customer cannot predict. Keys go straight into
 * the existing «افتحها من اطلبها» balance (customer_reward_accounts +
 * reward_key_ledger) — no separate key wallet. Radar ships DISABLED and
 * never changes the rewards (افتحها) on/off state.
 */

export interface RadarSettings {
  is_enabled: boolean;
  monthly_limit: number;
  eligible_limit: number;
  daily_limit: number;
  radius_meters: number;
  cycle_start_day: number;
  challenge_ttl_hours: number;
}

const DEFAULTS: RadarSettings = {
  is_enabled: false,
  monthly_limit: 10,
  eligible_limit: 3,
  daily_limit: 1,
  radius_meters: 1500,
  cycle_start_day: 1,
  challenge_ttl_hours: 12,
};

export function initRadarTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS radar_settings (
      id TEXT PRIMARY KEY,
      is_enabled INTEGER NOT NULL DEFAULT 0,
      monthly_limit INTEGER NOT NULL DEFAULT 10,
      eligible_limit INTEGER NOT NULL DEFAULT 3,
      daily_limit INTEGER NOT NULL DEFAULT 1,
      radius_meters INTEGER NOT NULL DEFAULT 1500,
      cycle_start_day INTEGER NOT NULL DEFAULT 1,
      challenge_ttl_hours INTEGER NOT NULL DEFAULT 12,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS radar_challenges (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      captain_id TEXT NOT NULL,
      captain_has_order INTEGER NOT NULL,
      is_key_eligible INTEGER NOT NULL DEFAULT 0,
      cycle_key TEXT NOT NULL,
      day_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      customer_answer INTEGER,
      is_correct INTEGER,
      key_granted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      answered_at TEXT,
      UNIQUE(customer_id, day_key)
    );
    CREATE INDEX IF NOT EXISTS idx_radar_challenges_cust_cycle
      ON radar_challenges(customer_id, cycle_key);
    CREATE INDEX IF NOT EXISTS idx_radar_challenges_created
      ON radar_challenges(created_at DESC);
  `);
  db.prepare(
    `INSERT OR IGNORE INTO radar_settings
       (id, is_enabled, monthly_limit, eligible_limit, daily_limit, radius_meters, cycle_start_day, challenge_ttl_hours)
     VALUES ('default', 0, ?, ?, ?, ?, ?, ?)`
  ).run(
    DEFAULTS.monthly_limit,
    DEFAULTS.eligible_limit,
    DEFAULTS.daily_limit,
    DEFAULTS.radius_meters,
    DEFAULTS.cycle_start_day,
    DEFAULTS.challenge_ttl_hours
  );
}

export function getRadarSettings(): RadarSettings {
  initRadarTables();
  const row = db.prepare('SELECT * FROM radar_settings WHERE id = ?').get('default') as
    | Record<string, unknown>
    | undefined;
  if (!row) return { ...DEFAULTS };
  return {
    is_enabled: Number(row.is_enabled || 0) === 1,
    monthly_limit: Math.max(0, Number(row.monthly_limit ?? DEFAULTS.monthly_limit)),
    eligible_limit: Math.max(0, Number(row.eligible_limit ?? DEFAULTS.eligible_limit)),
    daily_limit: Math.max(1, Number(row.daily_limit ?? DEFAULTS.daily_limit)),
    radius_meters: Math.max(50, Number(row.radius_meters ?? DEFAULTS.radius_meters)),
    cycle_start_day: Math.min(28, Math.max(1, Number(row.cycle_start_day ?? 1))),
    challenge_ttl_hours: Math.max(1, Number(row.challenge_ttl_hours ?? DEFAULTS.challenge_ttl_hours)),
  };
}

/** Egypt-local day/cycle keys. Cycle starts on cycle_start_day each month. */
export function egyptDayAndCycle(now: Date, cycleStartDay: number): { dayKey: string; cycleKey: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
  const y = get('year');
  const m = get('month');
  const d = get('day');
  const dayKey = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  let cy = y;
  let cm = m;
  if (d < cycleStartDay) {
    cm -= 1;
    if (cm === 0) {
      cm = 12;
      cy -= 1;
    }
  }
  const cycleKey = `${cy}-${String(cm).padStart(2, '0')}-d${cycleStartDay}`;
  return { dayKey, cycleKey };
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const TERMINAL_ORDER_STATUSES = ['delivered', 'cancelled', 'canceled', 'refunded', 'completed', 'rejected', 'closed'];

export function captainHasActiveOrder(captainId: string): boolean {
  const placeholders = TERMINAL_ORDER_STATUSES.map(() => '?').join(',');
  const row = db
    .prepare(
      `SELECT id FROM orders WHERE captain_id = ? AND status NOT IN (${placeholders}) LIMIT 1`
    )
    .get(captainId, ...TERMINAL_ORDER_STATUSES) as { id: string } | undefined;
  return Boolean(row);
}

interface ChallengeRow {
  id: string;
  customer_id: string;
  captain_id: string;
  captain_has_order: number;
  is_key_eligible: number;
  cycle_key: string;
  day_key: string;
  status: string;
  customer_answer: number | null;
  is_correct: number | null;
  key_granted: number;
  created_at: string;
  expires_at: string;
  answered_at: string | null;
}

/**
 * Create a challenge if all limits allow. Eligibility is drawn so that a
 * customer who receives the full monthly quota ends with exactly
 * eligible_limit key-eligible challenges, in unpredictable order.
 * Returns the challenge row, or null when not allowed.
 */
export function createRadarChallenge(params: {
  customerId: string;
  captainId: string;
  now?: Date;
}): ChallengeRow | null {
  const settings = getRadarSettings();
  if (!settings.is_enabled) return null;
  const now = params.now ?? new Date();
  const { dayKey, cycleKey } = egyptDayAndCycle(now, settings.cycle_start_day);

  const tx = db.transaction((): ChallengeRow | null => {
    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN cycle_key = ? THEN 1 ELSE 0 END) AS cycle_count,
           SUM(CASE WHEN cycle_key = ? AND is_key_eligible = 1 THEN 1 ELSE 0 END) AS eligible_count,
           SUM(CASE WHEN day_key = ? THEN 1 ELSE 0 END) AS day_count
         FROM radar_challenges WHERE customer_id = ?`
      )
      .get(cycleKey, cycleKey, dayKey, params.customerId) as {
      cycle_count: number | null;
      eligible_count: number | null;
      day_count: number | null;
    };
    const cycleCount = Number(counts.cycle_count || 0);
    const eligibleCount = Number(counts.eligible_count || 0);
    const dayCount = Number(counts.day_count || 0);
    if (cycleCount >= settings.monthly_limit) return null;
    if (dayCount >= settings.daily_limit) return null;

    const remainingSlots = settings.monthly_limit - cycleCount;
    const remainingEligible = Math.max(0, settings.eligible_limit - eligibleCount);
    let isEligible = false;
    if (remainingEligible > 0) {
      if (remainingEligible >= remainingSlots) {
        isEligible = true;
      } else {
        // Uniform draw: P(eligible) = remainingEligible / remainingSlots.
        const draw = crypto.randomInt(0, remainingSlots);
        isEligible = draw < remainingEligible;
      }
    }

    const hasOrder = captainHasActiveOrder(params.captainId);
    const id = uid('radar');
    const expiresAt = new Date(now.getTime() + settings.challenge_ttl_hours * 3600_000).toISOString();
    try {
      db.prepare(
        `INSERT INTO radar_challenges
           (id, customer_id, captain_id, captain_has_order, is_key_eligible, cycle_key, day_key, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).run(id, params.customerId, params.captainId, hasOrder ? 1 : 0, isEligible ? 1 : 0, cycleKey, dayKey, expiresAt);
    } catch {
      return null; // UNIQUE(customer_id, day_key) — already challenged today
    }
    return db.prepare('SELECT * FROM radar_challenges WHERE id = ?').get(id) as ChallengeRow;
  });
  return tx();
}

export interface RadarAnswerResult {
  ok: boolean;
  error?: string;
  correct?: boolean;
  key_granted?: boolean;
  message_ar?: string;
  available_keys?: number;
}

/** Answer once. Correct + eligible grants exactly 1 key into افتحها balance. */
export function answerRadarChallenge(params: {
  challengeId: string;
  customerId: string;
  answerHasOrder: boolean;
  now?: Date;
}): RadarAnswerResult {
  const now = params.now ?? new Date();
  const tx = db.transaction((): RadarAnswerResult => {
    const row = db
      .prepare('SELECT * FROM radar_challenges WHERE id = ? AND customer_id = ?')
      .get(params.challengeId, params.customerId) as ChallengeRow | undefined;
    if (!row) return { ok: false, error: 'التحدي غير موجود' };
    if (row.status === 'answered') return { ok: false, error: 'جاوبت على التحدي ده قبل كده' };
    if (Date.parse(row.expires_at) <= now.getTime()) {
      db.prepare(`UPDATE radar_challenges SET status = 'expired' WHERE id = ?`).run(row.id);
      return { ok: false, error: 'التحدي ده انتهى، استنى التحدي الجاي' };
    }
    const correct = (row.captain_has_order === 1) === params.answerHasOrder;
    const grant = correct && row.is_key_eligible === 1;
    const upd = db
      .prepare(
        `UPDATE radar_challenges
           SET status = 'answered', customer_answer = ?, is_correct = ?, key_granted = ?, answered_at = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(params.answerHasOrder ? 1 : 0, correct ? 1 : 0, grant ? 1 : 0, now.toISOString(), row.id);
    if (Number(upd.changes) !== 1) return { ok: false, error: 'جاوبت على التحدي ده قبل كده' };

    let availableKeys: number | undefined;
    if (grant) {
      // Same افتحها account + ledger; unique reference prevents double grant.
      db.prepare('INSERT OR IGNORE INTO customer_reward_accounts (customer_id) VALUES (?)').run(params.customerId);
      const existing = db
        .prepare(
          `SELECT id FROM reward_key_ledger WHERE customer_id = ? AND reason_type = 'radar_challenge' AND reference_order_id = ?`
        )
        .get(params.customerId, row.id) as { id: string } | undefined;
      if (!existing) {
        db.prepare(
          `INSERT INTO reward_key_ledger (id, customer_id, delta_keys, reason_type, reference_order_id, note_ar)
           VALUES (?, ?, 1, 'radar_challenge', ?, 'مفتاح من رادار اطلبها – تحدي المفتاح')`
        ).run(uid('rwkey'), params.customerId, row.id);
        db.prepare(
          `UPDATE customer_reward_accounts
             SET available_keys = available_keys + 1,
                 total_keys_earned = total_keys_earned + 1,
                 updated_at = datetime('now')
           WHERE customer_id = ?`
        ).run(params.customerId);
      }
      const acct = db
        .prepare('SELECT available_keys FROM customer_reward_accounts WHERE customer_id = ?')
        .get(params.customerId) as { available_keys: number } | undefined;
      availableKeys = Number(acct?.available_keys || 0);
    }

    const message_ar = !correct
      ? 'للأسف إجابتك مش صحيحة، حاول في تحدٍ قادم.'
      : grant
        ? 'إجابة صحيحة! 🎉 كسبت مفتاح جديد، ضيفناه لرصيدك في افتحها من اطلبها 🔑'
        : 'إجابة صحيحة! 👏 حظ أوفر في التحدي القادم.';
    return { ok: true, correct, key_granted: grant, message_ar, available_keys: availableKeys };
  });
  return tx();
}

/**
 * Scan: approved captains who are available/busy with a fresh location,
 * customers (active, fresh saved location, active customer push token)
 * within radius. Creates at most one challenge per customer per day and
 * pushes the challenge notification. No captain coordinates are exposed.
 */
export function scanRadarChallenges(push: RewardsPushDispatcher, now = new Date()): number {
  const settings = getRadarSettings();
  if (!settings.is_enabled) return 0;
  const captains = db
    .prepare(
      `SELECT id, lat, lng, location_updated_at FROM captains
        WHERE verification_status = 'approved'
          AND availability_status IN ('available', 'busy')
          AND lat IS NOT NULL AND lng IS NOT NULL`
    )
    .all() as Array<{ id: string; lat: number; lng: number; location_updated_at: string | null }>;
  const freshCaptains = captains.filter((c) => {
    if (!c.location_updated_at) return false;
    const ts = Date.parse(String(c.location_updated_at).replace(' ', 'T') + (String(c.location_updated_at).includes('T') ? '' : 'Z'));
    return Number.isFinite(ts) && now.getTime() - ts <= 15 * 60_000;
  });
  if (freshCaptains.length === 0) return 0;

  let customers: Array<{ id: string; last_lat: number; last_lng: number }> = [];
  try {
    customers = db
      .prepare(
        `SELECT c.id, c.last_lat, c.last_lng FROM customers c
          WHERE c.status = 'active' AND c.last_lat IS NOT NULL AND c.last_lng IS NOT NULL
            AND EXISTS (SELECT 1 FROM push_device_tokens t
                         WHERE t.user_id = c.id AND t.user_role = 'customer' AND t.is_active = 1)`
      )
      .all() as typeof customers;
  } catch {
    return 0; // push token table not ready yet
  }

  let created = 0;
  for (const customer of customers) {
    const near = freshCaptains.find(
      (c) => haversineMeters(c.lat, c.lng, customer.last_lat, customer.last_lng) <= settings.radius_meters
    );
    if (!near) continue;
    const challenge = createRadarChallenge({ customerId: customer.id, captainId: near.id, now });
    if (!challenge) continue;
    created += 1;
    push.enqueueSystemPushNotification({
      targetApp: 'customer',
      recipientId: customer.id,
      category: 'promo',
      titleAr: 'رادار اطلبها – تحدي المفتاح 🔑',
      bodyAr: 'كابتن اطلبها معدّي من منطقتك! 🚴‍♂️ تتوقع الكابتن معاه أوردر دلوقتي؟',
      deepLink: `radar:${challenge.id}`,
      sentBy: 'radar',
    });
  }
  return created;
}

function customerIdFromRequest(req: Request): string | null {
  const auth = req.auth as AuthContext | undefined;
  if (auth?.role === 'customer' && auth.id) return String(auth.id);
  return null;
}

export function registerRadarRoutes(app: Express, deps: RewardsPushDispatcher): void {
  initRadarTables();

  // Periodic proximity scan (no-op while disabled).
  const timer = setInterval(() => {
    try {
      scanRadarChallenges(deps);
    } catch (err) {
      console.error('[radar] scan failed', err);
    }
  }, 60_000);
  if (typeof timer.unref === 'function') timer.unref();

  // Customer: current pending challenge (never reveals eligibility/answer).
  app.get('/api/radar/me', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    const settings = getRadarSettings();
    const { cycleKey } = egyptDayAndCycle(new Date(), settings.cycle_start_day);
    const pending = db
      .prepare(
        `SELECT id, expires_at, created_at FROM radar_challenges
          WHERE customer_id = ? AND status = 'pending' AND expires_at > ?
          ORDER BY created_at DESC LIMIT 1`
      )
      .get(customerId, new Date().toISOString()) as
      | { id: string; expires_at: string; created_at: string }
      | undefined;
    const counts = db
      .prepare(
        `SELECT COUNT(*) AS sent,
                SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct,
                SUM(key_granted) AS keys
           FROM radar_challenges WHERE customer_id = ? AND cycle_key = ?`
      )
      .get(customerId, cycleKey) as { sent: number; correct: number | null; keys: number | null };
    return res.json({
      ok: true,
      enabled: settings.is_enabled,
      challenge: pending
        ? {
            id: pending.id,
            question_ar: 'كابتن اطلبها معدّي من منطقتك! 🚴‍♂️ تتوقع الكابتن معاه أوردر دلوقتي؟',
            options: [
              { value: true, label_ar: 'معاه أوردر 📦' },
              { value: false, label_ar: 'مش معاه أوردر 🛵' },
            ],
            expires_at: pending.expires_at,
          }
        : null,
      cycle: {
        sent: Number(counts.sent || 0),
        monthly_limit: settings.monthly_limit,
        correct: Number(counts.correct || 0),
        keys_won: Number(counts.keys || 0),
      },
    });
  });

  app.post('/api/radar/challenges/:id/answer', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    if (typeof req.body?.has_order !== 'boolean') {
      return res.status(400).json({ error: 'اختار: معاه أوردر ولا مش معاه أوردر' });
    }
    const result = answerRadarChallenge({
      challengeId: String(req.params.id),
      customerId,
      answerHasOrder: req.body.has_order,
    });
    if (!result.ok) return res.status(409).json({ ok: false, error: result.error });
    return res.json(result);
  });

  // Admin: settings + stats + detailed log.
  app.get('/api/admin/radar', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const settings = getRadarSettings();
    const stats = db
      .prepare(
        `SELECT COUNT(*) AS sent,
                SUM(CASE WHEN status = 'answered' THEN 1 ELSE 0 END) AS answered,
                SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct,
                SUM(CASE WHEN is_correct = 0 THEN 1 ELSE 0 END) AS wrong,
                SUM(key_granted) AS keys_granted,
                COUNT(DISTINCT customer_id) AS customers
           FROM radar_challenges`
      )
      .get() as Record<string, number | null>;
    const customerId = String(req.query.customer_id || '').trim();
    const log = (
      customerId
        ? db
            .prepare(
              `SELECT rc.*, c.full_name AS customer_name, c.phone AS customer_phone
                 FROM radar_challenges rc LEFT JOIN customers c ON c.id = rc.customer_id
                WHERE rc.customer_id = ? ORDER BY rc.created_at DESC LIMIT 200`
            )
            .all(customerId)
        : db
            .prepare(
              `SELECT rc.*, c.full_name AS customer_name, c.phone AS customer_phone
                 FROM radar_challenges rc LEFT JOIN customers c ON c.id = rc.customer_id
                ORDER BY rc.created_at DESC LIMIT 200`
            )
            .all()
    ) as Array<Record<string, unknown>>;
    return res.json({
      ok: true,
      settings,
      stats: {
        sent: Number(stats.sent || 0),
        answered: Number(stats.answered || 0),
        correct: Number(stats.correct || 0),
        wrong: Number(stats.wrong || 0),
        keys_granted: Number(stats.keys_granted || 0),
        customers: Number(stats.customers || 0),
      },
      log,
    });
  });

  app.put('/api/admin/radar/settings', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const cur = getRadarSettings();
    const num = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
    };
    const next: RadarSettings = {
      is_enabled: typeof req.body?.is_enabled === 'boolean' ? req.body.is_enabled : cur.is_enabled,
      monthly_limit: num(req.body?.monthly_limit, cur.monthly_limit, 0, 100),
      eligible_limit: num(req.body?.eligible_limit, cur.eligible_limit, 0, 100),
      daily_limit: num(req.body?.daily_limit, cur.daily_limit, 1, 10),
      radius_meters: num(req.body?.radius_meters, cur.radius_meters, 50, 20000),
      cycle_start_day: num(req.body?.cycle_start_day, cur.cycle_start_day, 1, 28),
      challenge_ttl_hours: num(req.body?.challenge_ttl_hours, cur.challenge_ttl_hours, 1, 72),
    };
    if (next.eligible_limit > next.monthly_limit) next.eligible_limit = next.monthly_limit;
    db.prepare(
      `UPDATE radar_settings
          SET is_enabled = ?, monthly_limit = ?, eligible_limit = ?, daily_limit = ?,
              radius_meters = ?, cycle_start_day = ?, challenge_ttl_hours = ?, updated_at = datetime('now')
        WHERE id = 'default'`
    ).run(
      next.is_enabled ? 1 : 0,
      next.monthly_limit,
      next.eligible_limit,
      next.daily_limit,
      next.radius_meters,
      next.cycle_start_day,
      next.challenge_ttl_hours
    );
    return res.json({ ok: true, settings: getRadarSettings() });
  });
}
