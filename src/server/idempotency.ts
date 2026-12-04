import type { Request, Response } from 'express';
import { db } from './db.ts';

export interface IdempotentReplayRecord {
  statusCode: number;
  body: Record<string, unknown>;
}

/**
 * Extracts a normalized Idempotency-Key from request headers (or optional body fallback).
 * Compatible with existing `api_idempotency_keys` table without introducing any conflicting store.
 */
export function extractIdempotencyKey(req: Request): string | null {
  const raw =
    req.headers['idempotency-key'] ??
    req.headers['x-idempotency-key'] ??
    (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).idempotency_key : undefined);
  const str = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = String(str || '').trim();
  if (!trimmed || trimmed.length > 140) return null;
  return trimmed;
}

/**
 * Looks up a non-expired saved idempotent response for (key, scope, actorId).
 */
export function readIdempotentReplay(
  key: string,
  scope: string,
  actorId: string
): IdempotentReplayRecord | null {
  try {
    const row = db
      .prepare(
        "SELECT actor_id, status_code, response_json FROM api_idempotency_keys WHERE idempotency_key = ? AND scope = ? AND expires_at > datetime('now') LIMIT 1"
      )
      .get(key, scope) as { actor_id: string; status_code: number; response_json: string } | undefined;
    if (!row) return null;
    if (row.actor_id && actorId && row.actor_id !== actorId) return null;
    return {
      statusCode: Number(row.status_code) || 200,
      body: JSON.parse(row.response_json || '{}') as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

export interface SaveIdempotentResponseParams {
  idempotencyKey: string;
  scope: string;
  actorId: string;
  statusCode: number;
  body: Record<string, unknown>;
  ttlHours?: number;
}

/**
 * Saves an idempotent response into the existing `api_idempotency_keys` table with 24h TTL.
 */
export function saveIdempotentResponse(params: SaveIdempotentResponseParams): void;
export function saveIdempotentResponse(
  key: string,
  scope: string,
  actorId: string,
  statusCode: number,
  body: Record<string, unknown>,
  ttlHours?: number
): void;
export function saveIdempotentResponse(
  keyOrParams: string | SaveIdempotentResponseParams,
  scopeArg?: string,
  actorIdArg?: string,
  statusCodeArg?: number,
  bodyArg?: Record<string, unknown>,
  ttlHoursArg = 24
): void {
  const key = typeof keyOrParams === 'string' ? keyOrParams : keyOrParams.idempotencyKey;
  const scope = typeof keyOrParams === 'string' ? (scopeArg ?? '') : keyOrParams.scope;
  const actorId = typeof keyOrParams === 'string' ? (actorIdArg ?? '') : keyOrParams.actorId;
  const statusCode = typeof keyOrParams === 'string' ? (statusCodeArg ?? 200) : keyOrParams.statusCode;
  const body = typeof keyOrParams === 'string' ? (bodyArg ?? {}) : keyOrParams.body;
  const ttlHours = typeof keyOrParams === 'string' ? ttlHoursArg : (keyOrParams.ttlHours ?? 24);
  if (!key || !scope) return;

  const safeHours = Math.max(1, Math.min(72, Math.floor(ttlHours)));
  try {
    db.prepare(
      "DELETE FROM api_idempotency_keys WHERE idempotency_key = ? AND scope = ? AND expires_at <= datetime('now')"
    ).run(key, scope);
    db.prepare(`
      INSERT OR REPLACE INTO api_idempotency_keys
        (idempotency_key, scope, actor_id, status_code, response_json, expires_at)
      VALUES (?, ?, ?, ?, ?, datetime('now', '+' || ? || ' hours'))
    `).run(key, scope, actorId, statusCode, JSON.stringify(body), safeHours);
  } catch (err) {
    console.warn('[Idempotency] Save skipped:', err instanceof Error ? err.message : err);
  }
}

/**
 * Convenience helper: returns true and sends cached replay if key already succeeded.
 */
export function sendIdempotentReplayIfExists(
  req: Request,
  res: Response,
  scope: string,
  actorId: string
): boolean {
  const key = extractIdempotencyKey(req);
  if (!key) return false;
  const replay = readIdempotentReplay(key, scope, actorId);
  if (!replay) return false;
  res.setHeader('X-Idempotency-Replayed', 'true');
  res.status(replay.statusCode).json(replay.body);
  return true;
}
