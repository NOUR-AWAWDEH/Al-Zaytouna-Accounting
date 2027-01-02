import { CODE } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError, errors } from '../errors.js';
import { assertDateEditable, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

const WITHDRAWAL_ACCOUNTS = Object.freeze({
  owner_personal: CODE.OWNER_DRAWINGS,
  family: CODE.FAMILY_WITHDRAWALS,
  other: CODE.OTHER_WITHDRAWALS,
});

function debitAccountFor(withdrawalType, recoverable) {
  if (!recoverable) return WITHDRAWAL_ACCOUNTS[withdrawalType];
  // Recoverable amounts are advances/receivables, never permanent drawings.
  return withdrawalType === 'family' ? CODE.FAMILY_ADVANCES : CODE.RECEIVABLE;
}

function validateInput(db, data) {
  const withdrawalDate = assertValidDate(db, data.date ?? data.withdrawal_date);
  const withdrawalType = data.withdrawal_type ?? data.withdrawalType;
  if (!WITHDRAWAL_ACCOUNTS[withdrawalType]) {
    throw new AppError('INVALID_WITHDRAWAL_TYPE', 'نوع السحب غير صالح');
  }
  const amount = assertAmount(data.amount);
  const recoverable = data.recoverable === undefined || data.recoverable === null
    ? 0
    : Number(data.recoverable);
  if (![0, 1].includes(recoverable)) throw new AppError('INVALID_RECOVERABLE', 'قيمة الاسترداد غير صالحة');
  return {
    withdrawalDate,
    withdrawalType,
    amount,
    beneficiary: normalizeText(data.beneficiary),
    recoverable,
    description: normalizeText(data.description),
    notes: normalizeText(data.notes),
  };
}

function withdrawalLines(input) {
  return [
    { accountCode: debitAccountFor(input.withdrawalType, input.recoverable), debit: input.amount, credit: 0, memo: input.description },
    { accountCode: CODE.CASH, debit: 0, credit: input.amount, memo: input.description },
  ];
}

export function listWithdrawals(db, { from = null, to = null, withdrawalType = null, recoverable = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('withdrawal_date', { from, to });
  const params = [...range.params];
  let extra = includeVoided ? '' : 'AND is_voided = 0';
  if (withdrawalType) { extra += ' AND withdrawal_type = ?'; params.push(withdrawalType); }
  if (recoverable !== null) { extra += ' AND recoverable = ?'; params.push(Number(recoverable)); }
  return db.prepare(`SELECT * FROM withdrawals WHERE 1=1 ${range.sql} ${extra} ORDER BY withdrawal_date DESC, id DESC`).all(...params);
}

export function createWithdrawal(db, data) {
  const input = validateInput(db, data);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_withdrawal', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, input.withdrawalDate);
    const res = db.prepare(`INSERT INTO withdrawals
      (withdrawal_date, withdrawal_type, amount, beneficiary, recoverable, description, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      input.withdrawalDate, input.withdrawalType, input.amount, input.beneficiary,
      input.recoverable, input.description, input.notes,
    );
    const id = Number(res.lastInsertRowid);
    postJournal(db, {
      entryDate: input.withdrawalDate,
      referenceType: 'withdrawal',
      referenceId: id,
      description: `سحب: ${input.description || input.beneficiary || input.withdrawalType}`,
      lines: withdrawalLines(input),
    });
    recordIdempotency(db, idempotency, { referenceType: 'withdrawal', referenceId: id });
    return getRow(db, 'withdrawals', id);
  });
}

export function updateWithdrawal(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'withdrawals', id);
    assertDateEditable(db, existing.withdrawal_date);
    if (existing.settled_amount > 0) throw errors.unsettledWithdrawal();
    const input = validateInput(db, { ...existing, ...data });
    assertDateEditable(db, input.withdrawalDate);
    voidJournal(db, 'withdrawal', id, 'تعديل عملية سحب');
    db.prepare(`UPDATE withdrawals SET withdrawal_date = ?, withdrawal_type = ?, amount = ?,
      beneficiary = ?, recoverable = ?, description = ?, notes = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(input.withdrawalDate, input.withdrawalType, input.amount, input.beneficiary,
        input.recoverable, input.description, input.notes, id);
    postJournal(db, {
      entryDate: input.withdrawalDate,
      referenceType: 'withdrawal',
      referenceId: id,
      description: `سحب (معدّل): ${input.description || input.beneficiary || input.withdrawalType}`,
      lines: withdrawalLines(input),
    });
    return getRow(db, 'withdrawals', id);
  });
}

export function voidWithdrawal(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'withdrawals', id);
    assertDateEditable(db, existing.withdrawal_date);
    if (existing.settled_amount > 0) throw errors.unsettledWithdrawal();
    voidJournal(db, 'withdrawal', id, reason);
    db.prepare(`UPDATE withdrawals SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء عملية سحب', id);
    return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
  });
}

/** Records repayment of a recoverable advance back into the business cash. */
export function settleWithdrawal(db, id, data = {}) {
  const { date, amount, notes = '' } = data;
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'settle_withdrawal', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM withdrawal_settlements WHERE id = ?').get(idempotency.existing.reference_id);
    }
    const existing = getRow(db, 'withdrawals', id);
    if (!existing.recoverable) {
      throw new AppError('NOT_RECOVERABLE', 'هذا السحب مسجّل كسحب نهائي وليس سلفة قابلة للاسترداد');
    }
    const settlementDate = assertValidDate(db, date);
    const settlementAmount = assertAmount(amount);
    assertDateEditable(db, settlementDate);
    const remaining = Number(existing.amount) - Number(existing.settled_amount);
    if (settlementAmount > remaining) {
      throw new AppError('SETTLEMENT_EXCEEDS_BALANCE', 'المبلغ المسترد أكبر من رصيد السلفة المتبقي');
    }
    const res = db.prepare(`INSERT INTO withdrawal_settlements (withdrawal_id, settlement_date, amount, notes)
      VALUES (?, ?, ?, ?)`).run(id, settlementDate, settlementAmount, normalizeText(notes));
    const settlementId = Number(res.lastInsertRowid);
    db.prepare(`UPDATE withdrawals SET settled_amount = settled_amount + ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(settlementAmount, id);
    postJournal(db, {
      entryDate: settlementDate,
      referenceType: 'withdrawal_settlement',
      referenceId: settlementId,
      description: `استرداد سلفة: ${existing.beneficiary || 'سلفة'}`,
      lines: [
        { accountCode: CODE.CASH, debit: settlementAmount, credit: 0, memo: normalizeText(notes) },
        { accountCode: debitAccountFor(existing.withdrawal_type, 1), debit: 0, credit: settlementAmount, memo: normalizeText(notes) },
      ],
    });
    recordIdempotency(db, idempotency, { referenceType: 'withdrawal_settlement', referenceId: settlementId });
    return db.prepare('SELECT * FROM withdrawal_settlements WHERE id = ?').get(settlementId);
  });
}

export function withdrawalsSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('withdrawal_date', { from, to });
  const row = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total,
    COALESCE(SUM(CASE WHEN withdrawal_type = 'owner_personal' THEN amount ELSE 0 END), 0) AS owner_total,
    COALESCE(SUM(CASE WHEN withdrawal_type = 'family' THEN amount ELSE 0 END), 0) AS family_total,
    COALESCE(SUM(CASE WHEN withdrawal_type = 'other' THEN amount ELSE 0 END), 0) AS other_total,
    COALESCE(SUM(CASE WHEN recoverable = 1 THEN amount - settled_amount ELSE 0 END), 0) AS outstanding_advances
    FROM withdrawals WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  return {
    count: Number(row.count),
    total: Number(row.total),
    owner_total: Number(row.owner_total),
    family_total: Number(row.family_total),
    other_total: Number(row.other_total),
    outstanding_advances: Number(row.outstanding_advances),
  };
}
