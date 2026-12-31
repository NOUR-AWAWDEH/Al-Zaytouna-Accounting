import { withTransaction } from '../db/connection.js';

const MAX_DETAILS = 4000;

function safeDetails(details) {
  if (details == null || details === '') return '';
  try {
    const json = JSON.stringify(details);
    return json.length > MAX_DETAILS ? json.slice(0, MAX_DETAILS) + '…' : json;
  } catch {
    return '';
  }
}

function normalizeLevel(level) {
  return level === 'warning' || level === 'info' ? level : 'error';
}

/**
 * Records a process/system event in the local SQLite log.
 * Logging must never throw to callers (it is best-effort diagnostics).
 */
export function logEvent(db, {
  level = 'error',
  source = '',
  command = '',
  reference_type = '',
  reference_id = null,
  status = '',
  message_ar = '',
  details = null,
} = {}) {
  try {
    db.prepare(`INSERT INTO process_log
      (level, source, command, reference_type, reference_id, status, message_ar, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        normalizeLevel(level),
        String(source ?? '').slice(0, 120),
        String(command ?? '').slice(0, 120),
        String(reference_type ?? '').slice(0, 120),
        reference_id == null ? null : Number(reference_id),
        String(status ?? '').slice(0, 60),
        String(message_ar ?? '').slice(0, 1000),
        safeDetails(details),
      );
    return true;
  } catch {
    return false;
  }
}

export function listProcessLog(db, { level = null, status = null, limit = 200, from = null, to = null } = {}) {
  const clauses = [];
  const params = [];
  if (level) { clauses.push('level = ?'); params.push(String(level)); }
  if (status) { clauses.push('status = ?'); params.push(String(status)); }
  if (from) { clauses.push('date(occurred_at) >= date(?)'); params.push(String(from)); }
  if (to) { clauses.push('date(occurred_at) <= date(?)'); params.push(String(to)); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const lim = Math.max(1, Math.min(Number(limit) || 200, 1000));
  return db.prepare(`SELECT id, occurred_at, level, source, command, reference_type, reference_id, status, message_ar, details_json
    FROM process_log ${where}
    ORDER BY occurred_at DESC, id DESC
    LIMIT ?`).all(...params, lim);
}

export function clearProcessLog(db) {
  return withTransaction(db, () => {
    const info = db.prepare('DELETE FROM process_log').run();
    return { deleted: Number(info.changes ?? 0) };
  });
}
