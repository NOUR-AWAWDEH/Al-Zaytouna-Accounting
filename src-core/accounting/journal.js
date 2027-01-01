import { AppError, errors } from '../errors.js';
import { getSetting } from '../db/connection.js';
import { CODE } from '../db/accounts.js';

/** Returns true for a valid calendar date in ISO YYYY-MM-DD format. */
export function isIsoCalendarDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

/** Validates ISO date and ensures it is not before the approved accounting start date. */
export function assertValidDate(db, date) {
  if (!isIsoCalendarDate(date)) {
    throw errors.invalidDate(date);
  }
  const start = getSetting(db, 'accounting_start_date');
  if (start && date < start) {
    throw errors.beforeStartDate(start);
  }
  return date;
}

/** Validates an integer amount in agorots (1 NIS = 100 agorots). */
export function assertAmount(amount) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw errors.invalidAmount();
  }
  return amount;
}

/**
 * Posts a balanced journal entry. Caller must wrap in withTransaction when
 * combining with other writes.
 */
export function postJournal(db, { entryDate, referenceType, referenceId, description, lines }) {
  assertValidDate(db, entryDate);
  assertAmount(referenceId);
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new AppError('INVALID_LINES', 'يجب أن يحتوي القيد على سطرين على الأقل');
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const normalized = lines.map((line) => {
    const debit = line.debit ?? 0;
    const credit = line.credit ?? 0;
    if (!Number.isInteger(debit) || !Number.isInteger(credit) || debit < 0 || credit < 0) {
      throw errors.invalidAmount();
    }
    if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
      throw new AppError('INVALID_LINE', 'كل سطر قيد يجب أن يكون مديناً فقط أو دائناً فقط');
    }
    const account = db.prepare('SELECT code, is_active FROM accounts WHERE code = ?').get(String(line.accountCode));
    if (!account || !account.is_active) {
      throw errors.invalidAccount(line.accountCode);
    }
    totalDebit += debit;
    totalCredit += credit;
    return { accountCode: account.code, debit, credit, memo: line.memo ?? '' };
  });

  if (totalDebit !== totalCredit) {
    throw errors.unbalanced(totalDebit, totalCredit);
  }

  const res = db.prepare(`INSERT INTO journal_entries
    (entry_date, reference_type, reference_id, description, total_debit, total_credit)
    VALUES (?, ?, ?, ?, ?, ?)`).run(entryDate, referenceType, referenceId, description ?? '', totalDebit, totalCredit);
  const entryId = Number(res.lastInsertRowid);

  const insertLine = db.prepare(`INSERT INTO journal_entry_lines
    (entry_id, account_code, debit, credit, memo) VALUES (?, ?, ?, ?, ?)`);
  for (const line of normalized) {
    insertLine.run(entryId, line.accountCode, line.debit, line.credit, line.memo);
  }
  return entryId;
}

/** Voids (never deletes) the active journal entry for a transaction. */
export function voidJournal(db, referenceType, referenceId, reason = '') {
  const res = db.prepare(`UPDATE journal_entries
    SET is_voided = 1, void_reason = ?, voided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE reference_type = ? AND reference_id = ? AND is_voided = 0`)
    .run(reason || 'إلغاء أو تعديل العملية الأصلية', referenceType, referenceId);
  if (res.changes === 0) {
    throw errors.noJournal(referenceType, referenceId);
  }
  return res.changes;
}

export function getJournal(db, { from = null, to = null, accountCode = null, includeVoided = false } = {}) {
  const clauses = [];
  const params = [];
  if (!includeVoided) clauses.push('je.is_voided = 0');
  if (from) { clauses.push('je.entry_date >= ?'); params.push(from); }
  if (to) { clauses.push('je.entry_date <= ?'); params.push(to); }
  if (accountCode) { clauses.push('jl.account_code = ?'); params.push(accountCode); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`SELECT je.*, jl.account_code, jl.debit, jl.credit, jl.memo, a.name_ar AS account_name_ar
    FROM journal_entries je
    JOIN journal_entry_lines jl ON jl.entry_id = je.id
    JOIN accounts a ON a.code = jl.account_code
    ${where}
    ORDER BY je.entry_date, je.id, jl.id`).all(...params);
}

/** Raw debit-minus-credit balance of an account up to and including asOfDate. */
export function getRawBalance(db, accountCode, asOfDate = null) {
  const params = [accountCode];
  let dateClause = '';
  if (asOfDate) { dateClause = 'AND je.entry_date <= ?'; params.push(asOfDate); }
  const row = db.prepare(`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS balance
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND jl.account_code = ? ${dateClause}`).get(...params);
  return Number(row.balance);
}

/** Cash balance (account 101) in agorots. */
export function getCashBalance(db, asOfDate = null) {
  return getRawBalance(db, CODE.CASH, asOfDate);
}

export function getTrialBalance(db, asOfDate = null) {
  const params = asOfDate ? [asOfDate] : [];
  const dateClause = asOfDate ? 'AND je.entry_date <= ?' : '';
  return db.prepare(`SELECT a.code, a.name_ar, a.name_en, a.type, a.parent_code,
      COALESCE(SUM(t.debit), 0) AS total_debit,
      COALESCE(SUM(t.credit), 0) AS total_credit
    FROM accounts a
    LEFT JOIN (
      SELECT jl.account_code, jl.debit, jl.credit
      FROM journal_entry_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id
      WHERE je.is_voided = 0 ${dateClause}
    ) t ON t.account_code = a.code
    GROUP BY a.code
    ORDER BY a.code`).all(...params).map((row) => ({
    ...row,
    total_debit: Number(row.total_debit),
    total_credit: Number(row.total_credit),
    balance: Number(row.total_debit) - Number(row.total_credit),
  }));
}

/**
 * Trial-balance style account activity restricted to a period [from, to].
 * Used by period-bounded P&L and fiscal-year closing. Optionally excludes
 * `year_end_close` entries so a closed year still reports its original
 * revenue and expenses rather than zero after the closing transfer.
 */
export function getPeriodTrialBalance(db, from, to, { excludeYearEndClose = false } = {}) {
  const params = [from, to];
  const extra = excludeYearEndClose ? "AND je.reference_type <> 'year_end_close'" : '';
  return db.prepare(`SELECT a.code, a.name_ar, a.name_en, a.type, a.parent_code,
      COALESCE(SUM(t.debit), 0) AS total_debit,
      COALESCE(SUM(t.credit), 0) AS total_credit
    FROM accounts a
    LEFT JOIN (
      SELECT jl.account_code, jl.debit, jl.credit
      FROM journal_entry_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id
      WHERE je.is_voided = 0 AND je.entry_date >= ? AND je.entry_date <= ? ${extra}
    ) t ON t.account_code = a.code
    GROUP BY a.code
    ORDER BY a.code`).all(...params).map((row) => ({
    ...row,
    total_debit: Number(row.total_debit),
    total_credit: Number(row.total_credit),
    balance: Number(row.total_debit) - Number(row.total_credit),
  }));
}

/** Audits every active journal entry for balance integrity. */
export function verifyAllJournalsBalanced(db) {
  const entries = db.prepare(`SELECT je.id, je.reference_type, je.reference_id,
      COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
    FROM journal_entries je
    JOIN journal_entry_lines jl ON jl.entry_id = je.id
    WHERE je.is_voided = 0
    GROUP BY je.id`).all();
  const errorsFound = entries
    .filter((e) => e.debit !== e.credit || e.debit <= 0)
    .map((e) => ({ entryId: e.id, referenceType: e.reference_type, referenceId: e.reference_id, debit: e.debit, credit: e.credit }));
  return { valid: errorsFound.length === 0, checked: entries.length, errors: errorsFound };
}

/** Journal lines for a cash reconciliation difference (shortage or overage). */
export function cashDifferenceLines(difference) {
  // difference = expected - actual. Positive => shortage (expense), negative => overage (other income).
  const amount = Math.abs(difference);
  if (difference > 0) {
    return [
      { accountCode: CODE.CASH_SHORTAGE, debit: amount, credit: 0, memo: 'فرق العجز النقدي' },
      { accountCode: CODE.CASH, debit: 0, credit: amount, memo: 'تسوية النقدية الفعلية' },
    ];
  }
  return [
    { accountCode: CODE.CASH, debit: amount, credit: 0, memo: 'تسوية الزيادة النقدية' },
    { accountCode: CODE.OTHER_INCOME, debit: 0, credit: amount, memo: 'فرق الزيادة النقدية' },
  ];
}
