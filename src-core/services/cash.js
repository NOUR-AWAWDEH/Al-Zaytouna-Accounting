import { errors } from '../errors.js';
import { assertValidDate, cashDifferenceLines, getCashBalance, postJournal } from '../accounting/journal.js';
import { assertDateEditable, assertFiscalYearEditable, dateRangeFilter, lastClosedSessionDate, normalizeText } from './helpers.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

/** Non-negative integer amount in agorots (physical cash cannot be negative). */
function assertNonNegativeAmount(value) {
  if (!Number.isInteger(value) || value < 0) throw errors.invalidAmount();
  return value;
}

const METHOD_ALIASES = {
  actual: 'actual',
  counted: 'actual',
  physical: 'actual',
  derived: 'derived',
  estimated: 'derived',
  combined: 'combined',
};

function normalizeClosingMethod(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const method = METHOD_ALIASES[String(raw).trim().toLowerCase()];
  if (!method) throw errors.invalidClosingMethod();
  return method;
}

/**
 * Days (on/before asOf, after the last closed session) that have cash
 * movements but no cash session yet. Calendar days without cash movements —
 * and credit-only days, which never touch account 101 — are not unclosed
 * days and never block a later close. Everything is derived from the
 * journal-backed cash_movements view; nothing is hardcoded.
 */
export function getUnclosedCashDays(db, asOfDate = null) {
  const asOf = asOfDate ? assertValidDate(db, asOfDate) : null;
  const lastClosed = lastClosedSessionDate(db);
  const startAfter = lastClosed ?? '0000-00-00';
  const rows = db.prepare(`SELECT entry_date AS date,
      COUNT(*) AS movements_count,
      COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS net_movement
    FROM cash_movements
    WHERE reference_type != 'cash_session' AND entry_date > ?
      ${asOf ? 'AND entry_date <= ?' : ''}
    GROUP BY entry_date ORDER BY entry_date`).all(...(asOf ? [startAfter, asOf] : [startAfter]));
  return rows.map((row) => ({
    date: row.date,
    session_date: row.date,
    movements_count: Number(row.movements_count),
    net_movement: Number(row.net_movement),
    expected_closing_balance: getCashBalance(db, row.date),
  }));
}

/**
 * Computes the daily cash reconciliation preview from the journal-derived
 * cash_movements view. No hardcoded figures — everything comes from the DB.
 */
export function getCashPreview(db, date) {
  const sessionDate = assertValidDate(db, date);
  const lastClosed = lastClosedSessionDate(db);
  if (lastClosed && sessionDate <= lastClosed) {
    const existing = db.prepare('SELECT * FROM cash_sessions WHERE session_date = ?').get(sessionDate);
    if (existing) return { ...existing, already_closed: true, skipped_unclosed_days: [], movements: [] };
    throw errors.closedThrough(sessionDate, lastClosed);
  }

  const openingBalance = lastClosed ? getCashBalance(db, lastClosed) : 0;
  const startAfter = lastClosed ?? '0000-00-00';
  const movements = db.prepare(`SELECT * FROM cash_movements
    WHERE entry_date > ? AND entry_date <= ? AND reference_type != 'cash_session'
    ORDER BY entry_date, entry_id`).all(startAfter, sessionDate);

  let cashReceipts = 0;
  let cashPayments = 0;
  let withdrawals = 0;
  for (const m of movements) {
    const amount = Number(m.amount);
    if (m.direction === 'in') {
      cashReceipts += amount;
    } else if (m.reference_type === 'withdrawal') {
      withdrawals += amount;
    } else {
      cashPayments += amount;
    }
  }
  const expectedClosingBalance = openingBalance + cashReceipts - cashPayments - withdrawals;
  const unclosedDays = getUnclosedCashDays(db, sessionDate);
  return {
    session_date: sessionDate,
    opening_balance: openingBalance,
    cash_receipts: cashReceipts,
    cash_payments: cashPayments,
    withdrawals,
    expected_closing_balance: expectedClosingBalance,
    actual_closing_balance: null,
    actual_counted_balance: null,
    derived_balance: null,
    closing_method: null,
    difference: null,
    difference_note: '',
    already_closed: false,
    // Earlier days with cash movements that a close of this date would absorb.
    skipped_unclosed_days: unclosedDays.filter((d) => d.date < sessionDate),
    earliest_unclosed_date: unclosedDays[0]?.date ?? null,
    movements,
  };
}

/**
 * Closes the daily cash session and records any shortage/overage with an
 * explanation. Closing methods:
 *  - 'actual' (default): the day's physical cash was counted and entered.
 *  - 'derived': the day was not counted separately. Without a later count the
 *    closing balance is the book (expected) balance; with
 *    today_actual_balance + count_date it is derived backwards from that
 *    later physical count minus the intervening recorded movements. A
 *    derived balance is stored as derived, never as counted cash, and a
 *    note explaining the derivation is always required.
 *  - 'combined': closing this date absorbs earlier unclosed days that have
 *    cash movements. This is owner-only: the authenticated actor must have
 *    role 'owner' (passed by the dispatcher as `actor`, never read from the
 *    client payload). The legacy client boolean `allow_skipped_days` is
 *    ignored entirely, so an accountant API caller cannot bypass the rule by
 *    setting it. In-process trusted callers (tests/seed) pass an explicit
 *    actor such as { role: 'owner' }; a missing actor is not an owner.
 *    Otherwise the close is rejected and nothing is written. No reopening is
 *    offered: a closed session is immutable.
 */
export function closeCashSession(db, data = {}, actor = null) {
  const sessionDate = assertValidDate(db, data.date ?? data.session_date);
  const note = normalizeText(data.difference_note ?? data.differenceNote ?? '');
  const isOwnerActor = actor?.role === 'owner';
  const explicitMethod = normalizeClosingMethod(
    data.closing_method ?? data.closingMethod ?? data.method ?? data.actual_source ?? data.actualSource,
  );
  const todayActualRaw = data.today_actual_balance ?? data.todayActualBalance ?? data.counted_today_balance;
  const countDateRaw = data.count_date ?? data.countDate ?? data.today_date;
  const explicitDerivedRaw = data.derived_balance ?? data.derived_actual_balance ?? data.estimated_balance;
  const asOfRaw = data.as_of ?? data.asOf ?? countDateRaw ?? null;
  const asOf = asOfRaw ? assertValidDate(db, asOfRaw) : new Date().toISOString().slice(0, 10);

  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'close_cash_session', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(idempotency.existing.reference_id);
    }
    const preview = getCashPreview(db, sessionDate);
    if (preview.already_closed) throw errors.alreadyClosed(sessionDate);
    assertFiscalYearEditable(db, sessionDate);
    const skipped = preview.skipped_unclosed_days ?? [];
    if (skipped.length > 0 && !isOwnerActor) {
      throw errors.combinedCloseOwnerOnly(skipped.map((d) => d.date));
    }

    let method = explicitMethod;
    if (!method) {
      if (todayActualRaw != null || explicitDerivedRaw != null) method = 'derived';
      else if (skipped.length > 0) method = 'combined';
      else method = 'actual';
    }
    // 'combined' only describes a close that actually spans skipped days.
    if (method === 'combined' && skipped.length === 0) method = 'actual';

    let effectiveActual;
    let countedActual = null;
    let derivedBalance = null;
    let difference;

    if (method === 'derived') {
      if (explicitDerivedRaw != null && todayActualRaw != null) {
        throw errors.derivedCashInvalid('اختر طريقة تقدير واحدة: إما مبلغاً تقديرياً مباشراً أو اشتقاقاً من عدّ يوم لاحق، وليس الاثنين معاً');
      }
      if (explicitDerivedRaw != null) {
        derivedBalance = assertNonNegativeAmount(explicitDerivedRaw);
      } else if (todayActualRaw != null) {
        const countedToday = assertNonNegativeAmount(todayActualRaw);
        if (!countDateRaw) {
          throw errors.derivedCashInvalid('يرجى تحديد تاريخ العدّ الفعلي (count_date) عند الاشتقاق من عدّ يوم لاحق');
        }
        const countDate = assertValidDate(db, countDateRaw);
        if (!(countDate > sessionDate)) {
          throw errors.derivedCashInvalid('تاريخ العدّ الفعلي يجب أن يكون بعد تاريخ اليوم المراد إغلاقه تقديرياً');
        }
        const netAfter = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS net
          FROM cash_movements
          WHERE reference_type != 'cash_session' AND entry_date > ? AND entry_date <= ?`)
          .get(sessionDate, countDate);
        derivedBalance = countedToday - Number(netAfter.net);
        if (derivedBalance < 0) {
          throw errors.derivedCashInvalid('لا يمكن اشتقاق رصيد اليوم السابق: النقد المعدّ في اليوم اللاحق أقل من صافي الحركات المسجلة بعده؛ تأكد من اكتمال تسجيل الحركات أو أغلق اليوم بمبلغ فعلي معروف');
        }
      } else {
        // Paper-derived close: accept the book balance, unverified by a count.
        // A negative book balance can never be a physical closing (and would
        // break the next day's nonnegative opening), so it must be counted.
        derivedBalance = preview.expected_closing_balance;
        if (derivedBalance < 0) {
          throw errors.derivedCashInvalid('لا يمكن الإغلاق التقديري ليوم رصيده المحسوب سالب؛ يجب عدّ النقد الفعلي لذلك اليوم وإغلاقه فعلياً');
        }
      }
      effectiveActual = derivedBalance;
      difference = preview.expected_closing_balance - derivedBalance;
      if (!note) throw errors.derivedNoteRequired();
    } else {
      effectiveActual = assertNonNegativeAmount(
        data.actual_balance ?? data.actual_counted_balance ?? data.actual_counted,
      );
      countedActual = effectiveActual;
      difference = preview.expected_closing_balance - effectiveActual;
      if (difference !== 0 && !note) throw errors.differenceNoteRequired();
    }

    const isLate = sessionDate < asOf ? 1 : 0;
    const closingStatus = method === 'derived' ? 'derived_unverified' : 'closed';
    const actualSource = method === 'derived' ? 'derived' : 'counted';

    const res = db.prepare(`INSERT INTO cash_sessions (
      session_date, opening_balance, cash_receipts, cash_payments, withdrawals,
      expected_closing_balance, actual_closing_balance, actual_counted_balance, derived_balance,
      closing_method, closing_status, actual_source, is_late,
      difference, difference_note, is_reconciled
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      sessionDate, preview.opening_balance, preview.cash_receipts, preview.cash_payments,
      preview.withdrawals, preview.expected_closing_balance, effectiveActual, countedActual, derivedBalance,
      method, closingStatus, actualSource, isLate,
      difference, note, method === 'derived' ? 0 : 1,
    );
    const id = Number(res.lastInsertRowid);
    // Post the reconciliation difference so the ledger cash equals the closing
    // cash (counted for actual/combined, derived estimate for derived).
    if (difference !== 0) {
      const methodLabel = method === 'derived' ? ' (إغلاق تقديري)' : method === 'combined' ? ' (إغلاق مجمّع)' : '';
      postJournal(db, {
        entryDate: sessionDate,
        referenceType: 'cash_session',
        referenceId: id,
        description: `تسوية فرق النقدية${methodLabel}${note ? `: ${note}` : ''}`,
        lines: cashDifferenceLines(difference),
      });
    }
    recordIdempotency(db, idempotency, { referenceType: 'cash_session', referenceId: id });
    return db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(id);
  });
}

export function listCashSessions(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('session_date', { from, to });
  return db.prepare(`SELECT * FROM cash_sessions WHERE 1=1 ${range.sql} ORDER BY session_date DESC`).all(...range.params);
}

export function listCashMovements(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('entry_date', { from, to });
  return db.prepare(`SELECT * FROM cash_movements WHERE 1=1 ${range.sql} ORDER BY entry_date, entry_id`).all(...range.params);
}

export function getCashStatus(db, date = null) {
  const asOf = date ?? new Date().toISOString().slice(0, 10);
  const expected = getCashBalance(db, asOf);
  const lastSession = db.prepare('SELECT * FROM cash_sessions ORDER BY session_date DESC LIMIT 1').get();
  // A derived closing is an estimate, not counted cash: never report it as actual.
  const lastCounted = lastSession
    ? (lastSession.actual_counted_balance ?? (lastSession.closing_method === 'derived' ? null : lastSession.actual_closing_balance))
    : null;
  const unclosedDays = getUnclosedCashDays(db, asOf);
  return {
    as_of: asOf,
    expected_balance: expected,
    last_session_date: lastSession?.session_date ?? null,
    last_actual_balance: lastCounted != null ? Number(lastCounted) : null,
    last_counted_balance: lastCounted != null ? Number(lastCounted) : null,
    last_derived_balance: lastSession?.derived_balance != null ? Number(lastSession.derived_balance) : null,
    last_closing_method: lastSession?.closing_method ?? null,
    last_closing_status: lastSession?.closing_status ?? null,
    unreconciled_difference: lastCounted === null ? null : expected - Number(lastCounted),
    can_edit_from: lastSession ? nextDay(lastSession.session_date) : null,
    has_unclosed_days: unclosedDays.length > 0,
    unclosed_count: unclosedDays.length,
    earliest_unclosed_date: unclosedDays[0]?.date ?? null,
    unclosed_days: unclosedDays,
  };
}

function nextDay(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Re-exported for use by reports / dashboard.
export { assertDateEditable };
