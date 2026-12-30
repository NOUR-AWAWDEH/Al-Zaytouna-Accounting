import { errors } from '../errors.js';
import { assertValidDate, cashDifferenceLines, getCashBalance, postJournal } from '../accounting/journal.js';
import { assertDateEditable, dateRangeFilter, lastClosedSessionDate, normalizeText } from './helpers.js';
import { withTransaction } from '../db/connection.js';

/** Non-negative integer amount in agorots (physical cash cannot be negative). */
function assertNonNegativeAmount(value) {
  if (!Number.isInteger(value) || value < 0) throw errors.invalidAmount();
  return value;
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
    if (existing) return { ...existing, already_closed: true, movements: [] };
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
  return {
    session_date: sessionDate,
    opening_balance: openingBalance,
    cash_receipts: cashReceipts,
    cash_payments: cashPayments,
    withdrawals,
    expected_closing_balance: expectedClosingBalance,
    actual_closing_balance: null,
    difference: null,
    difference_note: '',
    already_closed: false,
    movements,
  };
}

/** Closes the daily cash session and records any shortage/overage with an explanation. */
export function closeCashSession(db, { date, actual_balance, difference_note = '' }) {
  const sessionDate = assertValidDate(db, date);
  const actual = assertNonNegativeAmount(actual_balance);
  return withTransaction(db, () => {
    const preview = getCashPreview(db, sessionDate);
    if (preview.already_closed) throw errors.alreadyClosed(sessionDate);
    const difference = preview.expected_closing_balance - actual;
    const note = normalizeText(difference_note);
    if (difference !== 0 && !note) throw errors.differenceNoteRequired();

    const res = db.prepare(`INSERT INTO cash_sessions (
      session_date, opening_balance, cash_receipts, cash_payments, withdrawals,
      expected_closing_balance, actual_closing_balance, difference, difference_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      sessionDate, preview.opening_balance, preview.cash_receipts, preview.cash_payments,
      preview.withdrawals, preview.expected_closing_balance, actual, difference, note,
    );
    const id = Number(res.lastInsertRowid);
    // Post the reconciliation difference so the ledger cash equals physical cash.
    if (difference !== 0) {
      postJournal(db, {
        entryDate: sessionDate,
        referenceType: 'cash_session',
        referenceId: id,
        description: `تسوية فرق النقدية${note ? `: ${note}` : ''}`,
        lines: cashDifferenceLines(difference),
      });
    }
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
  const lastReconciledActual = lastSession ? Number(lastSession.actual_closing_balance) : null;
  return {
    as_of: asOf,
    expected_balance: expected,
    last_session_date: lastSession?.session_date ?? null,
    last_actual_balance: lastReconciledActual,
    unreconciled_difference: lastReconciledActual === null ? null : expected - lastReconciledActual,
    can_edit_from: lastSession ? nextDay(lastSession.session_date) : null,
  };
}

function nextDay(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Re-exported for use by reports / dashboard.
export { assertDateEditable };
