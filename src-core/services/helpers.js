import { AppError, errors } from '../errors.js';

export function normalizeText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

/** Converts a NIS value (number or string, '.' or ',' decimal) to integer agorots. */
export function nisToAgorots(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) throw errors.invalidAmount();
    return Math.round(value * 100);
  }
  const normalized = String(value ?? '').trim().replace(/٫/g, '.').replace(/,/g, '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) throw errors.invalidAmount();
  const agorots = Math.round(Number(normalized) * 100);
  if (agorots <= 0) throw errors.invalidAmount();
  return agorots;
}

/** Returns the date of the latest closed cash session, or null. */
export function lastClosedSessionDate(db) {
  const row = db.prepare('SELECT MAX(session_date) AS d FROM cash_sessions').get();
  return row?.d ?? null;
}

/**
 * Prevents editing transactions inside an already reconciled/closed daily cash
 * period, which would invalidate the reconciliation.
 */
export function assertDateEditable(db, date) {
  const last = lastClosedSessionDate(db);
  if (last && date <= last) {
    throw new AppError('PERIOD_CLOSED', `يومية النقدية مقفلة حتى تاريخ ${last}؛ لا يمكن تعديل عمليات في هذه الفترة`);
  }
}

export function getRow(db, table, id) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND is_voided = 0`).get(id);
  if (!row) throw errors.notFound('العملية');
  return row;
}

export function dateRangeFilter(column, { from = null, to = null } = {}) {
  const clauses = [];
  const params = [];
  if (from) { clauses.push(`${column} >= ?`); params.push(from); }
  if (to) { clauses.push(`${column} <= ?`); params.push(to); }
  return { sql: clauses.length ? `AND ${clauses.join(' AND ')}` : '', params };
}
