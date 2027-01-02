import { createHash } from 'node:crypto';
import { AppError } from '../errors.js';

/**
 * Idempotency for money/stock creation commands (Step 3).
 *
 * A client generates one key per intended creation (frontend forms hold an
 * intent key from when the form opens until it succeeds or is discarded;
 * API/CLI callers may send `idempotency_key` explicitly). The check and the insert run
 * inside the same `BEGIN IMMEDIATE` transaction as the creation itself, so
 * concurrent duplicate requests serialize on the database lock: the second
 * waits, then sees the first request's row and returns the original record
 * instead of creating a duplicate. Reusing a key with a different payload
 * is rejected. When no key is sent, legacy behavior is unchanged.
 */

const EXCLUDED_KEYS = new Set(['idempotency_key', 'idempotencyKey', '_idem_actor_id']);
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function canonical(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => !EXCLUDED_KEYS.has(key)).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

function actorIdFrom(data) {
  const raw = Number(data?._idem_actor_id);
  return Number.isInteger(raw) && raw > 0 ? raw : null;
}

export function normalizeIdempotencyKey(data) {
  const raw = data?.idempotency_key ?? data?.idempotencyKey;
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !KEY_PATTERN.test(raw)) {
    throw new AppError(
      'INVALID_IDEMPOTENCY_KEY',
      'مفتاح عدم التكرار غير صالح؛ يجب أن يكون نصاً من 8 إلى 128 حرفاً (أحرف وأرقام و- و_)',
    );
  }
  return raw;
}

export function idempotencyRequestHash(command, data) {
  return createHash('sha256').update(`${command}\n${canonical(data ?? {})}`).digest('hex');
}

/**
 * Must be called inside the creation transaction, before any writes.
 * Returns null when no key was supplied, otherwise a pending record plus
 * `existing` (the stored row) when this key was already completed.
 */
export function beginIdempotency(db, command, data) {
  const key = normalizeIdempotencyKey(data);
  if (!key) return null;
  const actorId = actorIdFrom(data);
  const hash = idempotencyRequestHash(command, data);
  const existing = db.prepare(
    'SELECT * FROM idempotency_keys WHERE command = ? AND idempotency_key = ? AND actor_user_id IS ?',
  ).get(command, key, actorId);
  if (existing) {
    if (existing.request_hash !== hash) {
      throw new AppError(
        'IDEMPOTENCY_KEY_CONFLICT',
        'تم استخدام مفتاح عدم التكرار هذا لطلب مختلف؛ استخدم مفتاحاً جديداً لكل عملية جديدة',
      );
    }
    return { key, hash, actorId, existing };
  }
  return { key, hash, actorId, existing: null };
}

/** Must be called inside the same transaction, after the record is created. */
export function recordIdempotency(db, pending, { referenceType, referenceId }) {
  if (!pending) return;
  try {
    db.prepare(
      `INSERT INTO idempotency_keys
        (command, actor_user_id, idempotency_key, request_hash, reference_type, reference_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(pending.command, pending.actorId, pending.key, pending.hash, referenceType, Number(referenceId));
  } catch (error) {
    if (String(error?.message ?? '').includes('UNIQUE')) {
      throw new AppError(
        'IDEMPOTENCY_KEY_CONFLICT',
        'تم استخدام مفتاح عدم التكرار هذا لطلب مختلف؛ استخدم مفتاحاً جديداً لكل عملية جديدة',
      );
    }
    throw error;
  }
}

/** Convenience wrapper used by services: begin + remember the command name. */
export function beginIdempotentCreate(db, command, data) {
  const pending = beginIdempotency(db, command, data);
  if (pending) pending.command = command;
  return pending;
}
