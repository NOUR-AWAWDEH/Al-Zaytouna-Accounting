import { CODE } from '../db/accounts.js';
import { AppError, errors } from '../errors.js';
import { getPeriodTrialBalance, getTrialBalance, postJournal } from '../accounting/journal.js';
import { getSetting, withTransaction } from '../db/connection.js';
import { getUnclosedCashDays } from './cash.js';
import { normalizeText } from './helpers.js';
import { recordAuditEvent } from './auth.js';

const YEAR_END_CLOSE = 'year_end_close';
const RETAINED_EARNINGS_NAME = 'أرباح سنوات سابقة';

function currentIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function yearOf(date) {
  return Number(String(date ?? '').slice(0, 4));
}

function accountingStartDate(db) {
  return getSetting(db, 'accounting_start_date') || '2026-01-01';
}

function accountingStartYear(db) {
  return yearOf(accountingStartDate(db));
}

function normalizeYear(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    throw errors.fiscalYearInvalid();
  }
  return year;
}

/** Calendar year bounds, with the first year clipped to accounting_start_date. */
function computeYearBounds(db, year) {
  const y = normalizeYear(year);
  const start = accountingStartDate(db);
  const startYear = yearOf(start);
  if (y < startYear) throw errors.fiscalYearNotFound(y);
  const yearStart = y === startYear && start > `${y}-01-01` ? start : `${y}-01-01`;
  return { year: y, year_start: yearStart, year_end: `${y}-12-31` };
}

function getFiscalYearRow(db, year) {
  return db.prepare('SELECT * FROM fiscal_years WHERE year = ?').get(year);
}

function ensureFiscalYearRow(db, year) {
  const y = normalizeYear(year);
  const existing = getFiscalYearRow(db, y);
  if (existing) {
    if (existing.status === 'closed') return existing;
    // Keep an open year's bounds synchronized with accounting_start_date.
    const bounds = computeYearBounds(db, y);
    if (existing.year_start !== bounds.year_start || existing.year_end !== bounds.year_end) {
      db.prepare(`UPDATE fiscal_years SET year_start = ?, year_end = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
        .run(bounds.year_start, bounds.year_end, existing.id);
      return getFiscalYearRow(db, y);
    }
    return existing;
  }
  const bounds = computeYearBounds(db, y);
  db.prepare(`INSERT OR IGNORE INTO fiscal_years (year, year_start, year_end, status)
    VALUES (?, ?, ?, 'open')`).run(bounds.year, bounds.year_start, bounds.year_end);
  return getFiscalYearRow(db, y);
}

function ensureFiscalYearsThrough(db, lastYear) {
  const startYear = accountingStartYear(db);
  const last = Math.max(startYear, normalizeYear(lastYear));
  for (let y = startYear; y <= last; y += 1) {
    ensureFiscalYearRow(db, y);
  }
}

function dayBefore(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function periodActivity(db, bounds) {
  const tb = getPeriodTrialBalance(db, bounds.year_start, bounds.year_end, { excludeYearEndClose: true });
  const revenue = tb.filter((a) => a.type === 'revenue').map((a) => ({
    code: a.code,
    description: a.name_ar,
    amount: -a.balance,
  }));
  const expenseRows = tb.filter((a) => a.type === 'expense').map((a) => ({
    code: a.code,
    description: a.name_ar,
    amount: a.balance,
  }));
  const expense = expenseRows.filter((a) => a.amount !== 0);
  const totalRevenue = revenue.reduce((s, r) => s + Number(r.amount || 0), 0);
  const totalExpenses = expense.reduce((s, r) => s + Number(r.amount || 0), 0);
  const closingLines = [];
  // Close every revenue and expense account with non-zero period activity.
  for (const account of tb) {
    if (!['revenue', 'expense'].includes(account.type) || account.balance === 0) continue;
    const amount = Math.abs(account.balance);
    const isDebitClosing = account.balance < 0;
    closingLines.push({
      accountCode: account.code,
      accountName: account.name_ar,
      debit: isDebitClosing ? amount : 0,
      credit: isDebitClosing ? 0 : amount,
      memo: `إقفال حساب ${account.name_ar}`,
    });
  }
  const debitBeforeResult = closingLines.reduce((s, l) => s + l.debit, 0);
  const creditBeforeResult = closingLines.reduce((s, l) => s + l.credit, 0);
  const netResult = totalRevenue - totalExpenses;
  if (debitBeforeResult !== creditBeforeResult) {
    const retained = db.prepare('SELECT code, name_ar FROM accounts WHERE code = ?').get(CODE.RETAINED_EARNINGS);
    const accountName = retained?.name_ar || RETAINED_EARNINGS_NAME;
    if (debitBeforeResult > creditBeforeResult) {
      closingLines.push({
        accountCode: CODE.RETAINED_EARNINGS,
        accountName,
        debit: 0,
        credit: debitBeforeResult - creditBeforeResult,
        memo: 'ترحيل صافي الربح إلى أرباح سنوات سابقة',
      });
    } else {
      closingLines.push({
        accountCode: CODE.RETAINED_EARNINGS,
        accountName,
        debit: creditBeforeResult - debitBeforeResult,
        credit: 0,
        memo: 'ترحيل صافي الخسارة إلى أرباح سنوات سابقة',
      });
    }
  }
  return {
    revenue,
    expenses: expense,
    total_revenue: totalRevenue,
    total_expenses: totalExpenses,
    net_result: netResult,
    closing_lines: closingLines,
    has_activity: closingLines.length > 0,
    totals: {
      debit: closingLines.reduce((s, l) => s + l.debit, 0),
      credit: closingLines.reduce((s, l) => s + l.credit, 0),
    },
  };
}

function decorateYear(db, row, today) {
  const actor = row.closed_by_user_id
    ? db.prepare('SELECT username, display_name FROM users WHERE id = ?').get(row.closed_by_user_id)
    : null;
  return {
    ...row,
    closed_by_username: actor?.username ?? null,
    closed_by_display_name: actor?.display_name ?? null,
    is_current: row.year === yearOf(today),
    eligible_to_close: row.status === 'open' && row.year_end < today,
    is_closed: row.status === 'closed',
  };
}

/**
 * Lists fiscal years from the accounting start year through the current year.
 * Rows are metadata only; no accounting records or opening journals are added.
 */
export function listFiscalYears(db, { today = currentIsoDate() } = {}) {
  const startYear = accountingStartYear(db);
  const todayYear = yearOf(today);
  if (Number.isInteger(todayYear) && todayYear >= startYear) {
    ensureFiscalYearsThrough(db, todayYear);
  }
  const rows = db.prepare('SELECT * FROM fiscal_years ORDER BY year').all()
    .filter((row) => row.year >= startYear || row.status === 'closed');
  const years = rows.map((row) => {
    const activity = periodActivity(db, { year_start: row.year_start, year_end: row.year_end });
    return {
      ...decorateYear(db, row, today),
      total_revenue: activity.total_revenue,
      total_expenses: activity.total_expenses,
      net_result: activity.net_result,
      has_activity: activity.has_activity,
    };
  });
  const pendingCloseYears = years
    .filter((row) => row.status === 'open' && row.year_end < today)
    .map((row) => row.year);
  const current = years.find((row) => row.year === todayYear) ?? null;
  return {
    today,
    years,
    pending_close_years: pendingCloseYears,
    current_fiscal_year: current,
  };
}

/** Returns the fiscal-year row containing a date (creating metadata if needed). */
export function getFiscalYearForDate(db, date) {
  const year = yearOf(date);
  if (!Number.isInteger(year) || year < accountingStartYear(db)) return null;
  try {
    const row = ensureFiscalYearRow(db, year);
    return decorateYear(db, row, currentIsoDate());
  } catch (error) {
    if (error instanceof AppError && error.code === 'FISCAL_YEAR_NOT_FOUND') return null;
    throw error;
  }
}

/** Resolves a fiscal-year number to its date range for reports. */
export function resolveFiscalYearRange(db, year) {
  const y = normalizeYear(year);
  const row = getFiscalYearRow(db, y);
  if (row) {
    return {
      year: row.year,
      year_start: row.year_start,
      year_end: row.year_end,
      status: row.status,
    };
  }
  const bounds = computeYearBounds(db, y);
  return { ...bounds, status: 'open' };
}

function buildProjectedOpeningBalances(db, asOfDate, closingLines = null) {
  const tb = getTrialBalance(db, asOfDate);
  const adjustments = new Map();
  if (closingLines) {
    for (const line of closingLines) {
      adjustments.set(
        line.accountCode,
        (adjustments.get(line.accountCode) ?? 0) + Number(line.debit) - Number(line.credit),
      );
    }
  }
  const rows = tb
    .map((account) => {
      const balance = Number(account.balance) + (adjustments.get(account.code) ?? 0);
      return {
        code: account.code,
        name_ar: account.name_ar,
        type: account.type,
        balance,
        debit: balance > 0 ? balance : 0,
        credit: balance < 0 ? -balance : 0,
      };
    })
    .filter((row) => row.balance !== 0);
  const totals = {
    debit: rows.reduce((s, r) => s + r.debit, 0),
    credit: rows.reduce((s, r) => s + r.credit, 0),
  };
  return { as_of: asOfDate, rows, totals };
}

/**
 * Read-only review of a proposed annual close: period result, closing journal
 * lines, blockers (unclosed cash days / earlier open years), and the derived
 * opening balances the next year will inherit.
 */
export function previewFiscalYearClose(db, year, { today = currentIsoDate() } = {}) {
  const y = normalizeYear(year);
  const todayYear = yearOf(today);
  if (Number.isInteger(todayYear) && y > todayYear) throw errors.fiscalYearNotEligible(y);
  ensureFiscalYearsThrough(db, Number.isInteger(todayYear) ? todayYear : y);
  const row = ensureFiscalYearRow(db, y);
  const activity = periodActivity(db, { year_start: row.year_start, year_end: row.year_end });
  const earlierOpenYears = db.prepare(`SELECT year FROM fiscal_years
    WHERE status = 'open' AND year < ? AND year >= ? ORDER BY year`)
    .all(y, accountingStartYear(db)).map((r) => r.year);
  const unclosedCashDays = getUnclosedCashDays(db, row.year_end);
  const activeClosing = db.prepare(`SELECT id FROM journal_entries
    WHERE reference_type = ? AND reference_id = ? AND is_voided = 0`).get(YEAR_END_CLOSE, y);
  const alreadyClosed = row.status === 'closed';
  const eligible = !alreadyClosed && row.year_end < today;
  const openingBalances = buildProjectedOpeningBalances(
    db,
    row.year_end,
    alreadyClosed ? null : activity.closing_lines,
  );
  return {
    year: y,
    today,
    fiscal_year: decorateYear(db, row, today),
    already_closed: alreadyClosed,
    eligible_to_close: eligible,
    earlier_open_years: earlierOpenYears,
    unclosed_cash_days: unclosedCashDays,
    revenue: activity.revenue,
    expenses: activity.expenses,
    total_revenue: activity.total_revenue,
    total_expenses: activity.total_expenses,
    net_result: activity.net_result,
    closing_lines: activity.closing_lines,
    closing_journal_required: activity.has_activity,
    closing_journal_entry_id: row.closing_journal_entry_id ?? activeClosing?.id ?? null,
    opening_balances: openingBalances,
    totals: activity.totals,
    can_close: eligible && earlierOpenYears.length === 0 && unclosedCashDays.length === 0
      && !activeClosing && !row.closing_journal_entry_id,
  };
}

/**
 * Closes one fiscal year atomically: optionally posts one balanced
 * `year_end_close` journal (401/402 and 501–514 -> 303), locks the year through
 * its year_end, and stores who/when in fiscal_years. No cash session or
 * inventory movement is created or modified.
 */
export function closeFiscalYear(db, data = {}, actorId = null, { today = currentIsoDate() } = {}) {
  const rawYear = typeof data === 'object' && data !== null
    ? (data.year ?? data.fiscal_year ?? data.fiscalYear)
    : data;
  const year = normalizeYear(rawYear);
  const notes = normalizeText(typeof data === 'object' && data !== null ? data.notes : '');

  return withTransaction(db, () => {
    const todayYear = yearOf(today);
    ensureFiscalYearsThrough(db, Math.max(year, Number.isInteger(todayYear) ? todayYear : year));
    const row = ensureFiscalYearRow(db, year);
    if (row.status === 'closed') throw errors.fiscalYearAlreadyClosed(year);
    if (row.year_end >= today) throw errors.fiscalYearNotEligible(year);

    const earlierOpenYears = db.prepare(`SELECT year FROM fiscal_years
      WHERE status = 'open' AND year < ? AND year >= ? ORDER BY year`)
      .all(year, accountingStartYear(db)).map((r) => r.year);
    if (earlierOpenYears.length > 0) throw errors.fiscalYearEarlierOpen(earlierOpenYears);

    const unclosedCashDays = getUnclosedCashDays(db, row.year_end);
    if (unclosedCashDays.length > 0) {
      throw errors.fiscalYearUnclosedCash(unclosedCashDays.map((d) => d.date));
    }

    const existingJournal = db.prepare(`SELECT id FROM journal_entries
      WHERE reference_type = ? AND reference_id = ? AND is_voided = 0`).get(YEAR_END_CLOSE, year);
    if (existingJournal || row.closing_journal_entry_id) {
      throw errors.fiscalYearAlreadyClosed(year);
    }

    const activity = periodActivity(db, { year_start: row.year_start, year_end: row.year_end });
    let entryId = null;
    if (activity.closing_lines.length > 0) {
      entryId = postJournal(db, {
        entryDate: row.year_end,
        referenceType: YEAR_END_CLOSE,
        referenceId: year,
        description: `قيد إقفال السنة المالية ${year} - ترحيل الإيرادات والمصروفات إلى أرباح سنوات سابقة`,
        lines: activity.closing_lines.map((line) => ({
          accountCode: line.accountCode,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo,
        })),
      });
    }

    const closedAt = new Date().toISOString();
    db.prepare(`UPDATE fiscal_years SET status = 'closed', closed_at = ?,
      closed_by_user_id = ?, closing_journal_entry_id = ?, notes = ?,
      updated_at = ? WHERE id = ?`)
      .run(closedAt, actorId ?? null, entryId, notes, closedAt, row.id);

    recordAuditEvent(
      db,
      actorId,
      'fiscal_year_closed',
      true,
      'ok',
      `تم إقفال السنة المالية ${year}`,
      {
        fiscal_year: year,
        ...(entryId ? { journal_entry_id: entryId } : {}),
        closing_entry_created: Boolean(entryId),
      },
    );

    const updated = getFiscalYearRow(db, year);
    return {
      fiscal_year: decorateYear(db, updated, today),
      closing_journal_entry_id: entryId,
      zero_activity: entryId === null,
      revenue: activity.revenue,
      expenses: activity.expenses,
      total_revenue: activity.total_revenue,
      total_expenses: activity.total_expenses,
      net_result: activity.net_result,
      closing_lines: activity.closing_lines,
      totals: activity.totals,
      opening_balances: buildProjectedOpeningBalances(
        db,
        row.year_end,
        entryId ? null : activity.closing_lines,
      ),
    };
  });
}

/**
 * Derived opening balances for a fiscal year: cumulative balances at the day
 * before its start (no synthetic opening journal entries are posted).
 */
export function getFiscalYearOpeningBalances(db, year) {
  const y = normalizeYear(year);
  const existing = getFiscalYearRow(db, y);
  const bounds = existing ?? computeYearBounds(db, y);
  const asOf = dayBefore(bounds.year_start);
  const opening = buildProjectedOpeningBalances(db, asOf);
  return {
    year: y,
    year_start: bounds.year_start,
    year_end: bounds.year_end,
    status: existing?.status ?? 'open',
    ...opening,
  };
}
