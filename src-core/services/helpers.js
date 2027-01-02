import { AppError, errors } from '../errors.js';

export const MAX_TEXT_LENGTH = 500;
export const MAX_LIST_ITEMS = 200;

export function normalizeText(value, maxLength = MAX_TEXT_LENGTH) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (text.length > maxLength) throw errors.textTooLong(maxLength);
  return text;
}

export function assertListLimit(list, maxItems = MAX_LIST_ITEMS) {
  if (Array.isArray(list) && list.length > maxItems) throw errors.tooManyItems(maxItems);
  return list;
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
 * Prevents editing transactions inside a closed fiscal year. This lock is
 * independent from the daily cash period lock and applies to every date on or
 * before a closed year's end.
 */
export function assertFiscalYearEditable(db, date) {
  const row = db.prepare(`SELECT year, year_end FROM fiscal_years
    WHERE status = 'closed' AND year_end >= ?
    ORDER BY year_end ASC LIMIT 1`).get(date);
  if (row) {
    throw errors.fiscalYearClosed(row.year, row.year_end);
  }
}

/**
 * Prevents editing transactions inside an already reconciled/closed daily cash
 * period or inside a closed fiscal year. Both locks are checked separately so
 * the caller gets the most specific Arabic error.
 */
export function assertDateEditable(db, date) {
  assertFiscalYearEditable(db, date);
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
