import { CODE } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError } from '../errors.js';
import { assertDateEditable, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { createLinkedLiability, voidLinkedLiability } from './liability-link.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

const FUNDING_RULES = Object.freeze({
  family_loan: { repayable: 1, creditAccount: CODE.LOANS_PAYABLE, debtType: 'loan' },
  other_loan: { repayable: 1, creditAccount: CODE.LOANS_PAYABLE, debtType: 'loan' },
  owner_capital: { repayable: 0, creditAccount: CODE.OWNER_CAPITAL, debtType: null },
  family_support: { repayable: 0, creditAccount: CODE.OTHER_INCOME, debtType: null },
  other_support: { repayable: 0, creditAccount: CODE.OTHER_INCOME, debtType: null },
});

function validateInput(db, data) {
  const fundingDate = assertValidDate(db, data.date ?? data.funding_date);
  const amount = assertAmount(data.amount);
  const fundingType = data.funding_type ?? data.fundingType;
  const rule = FUNDING_RULES[fundingType];
  if (!rule) throw new AppError('INVALID_FUNDING_TYPE', 'نوع التمويل غير صالح');
  const repayable = data.repayable === undefined || data.repayable === null
    ? rule.repayable
    : Number(data.repayable);
  if (![0, 1].includes(repayable) || repayable !== rule.repayable) {
    throw new AppError('REPAYABLE_MISMATCH', 'طبيعة التمويل (قابل للرد أو غير قابل للرد) لا تطابق النوع المختار');
  }
  return {
    fundingDate,
    sourceName: normalizeText(data.source_name ?? data.sourceName),
    amount,
    fundingType,
    repayable,
    notes: normalizeText(data.notes),
    creditAccount: rule.creditAccount,
    debtType: rule.debtType,
  };
}

function fundingLines(input) {
  return [
    { accountCode: CODE.CASH, debit: input.amount, credit: 0, memo: input.sourceName },
    { accountCode: input.creditAccount, debit: 0, credit: input.amount, memo: input.notes },
  ];
}

export function listFunding(db, { from = null, to = null, repayable = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('funding_date', { from, to });
  const params = [...range.params];
  let extra = includeVoided ? '' : 'AND is_voided = 0';
  if (repayable !== null) { extra += ' AND repayable = ?'; params.push(Number(repayable)); }
  return db.prepare(`SELECT * FROM funding WHERE 1=1 ${range.sql} ${extra} ORDER BY funding_date DESC, id DESC`).all(...params);
}

export function createFunding(db, data) {
  const input = validateInput(db, data);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_funding', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM funding WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, input.fundingDate);
    const res = db.prepare(`INSERT INTO funding
      (funding_date, source_name, amount, funding_type, repayable, notes)
      VALUES (?, ?, ?, ?, ?, ?)`).run(input.fundingDate, input.sourceName, input.amount, input.fundingType, input.repayable, input.notes);
    const id = Number(res.lastInsertRowid);
    postJournal(db, {
      entryDate: input.fundingDate,
      referenceType: 'funding',
      referenceId: id,
      description: `تمويل: ${input.sourceName || 'مصدر غير محدد'}`,
      lines: fundingLines(input),
    });
    if (input.repayable === 1) {
      createLinkedLiability(db, {
        creditorName: input.sourceName || 'ممول غير محدد',
        debtType: input.debtType,
        accountCode: CODE.LOANS_PAYABLE,
        debitAccountCode: CODE.CASH,
        amount: input.amount,
        debtDate: input.fundingDate,
        notes: `قرض تمويلي رقم ${id}`,
        sourceType: 'funding',
        sourceId: id,
      });
    }
    recordIdempotency(db, idempotency, { referenceType: 'funding', referenceId: id });
    return getRow(db, 'funding', id);
  });
}

export function updateFunding(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'funding', id);
    assertDateEditable(db, existing.funding_date);
    const input = validateInput(db, { ...existing, ...data });
    assertDateEditable(db, input.fundingDate);
    voidLinkedLiability(db, 'funding', id, 'تعديل عملية تمويل');
    voidJournal(db, 'funding', id, 'تعديل عملية تمويل');
    db.prepare(`UPDATE funding SET funding_date = ?, source_name = ?, amount = ?, funding_type = ?,
      repayable = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(input.fundingDate, input.sourceName, input.amount, input.fundingType, input.repayable, input.notes, id);
    postJournal(db, {
      entryDate: input.fundingDate,
      referenceType: 'funding',
      referenceId: id,
      description: `تمويل (معدّل): ${input.sourceName || 'مصدر غير محدد'}`,
      lines: fundingLines(input),
    });
    if (input.repayable === 1) {
      createLinkedLiability(db, {
        creditorName: input.sourceName || 'ممول غير محدد',
        debtType: input.debtType,
        accountCode: CODE.LOANS_PAYABLE,
        debitAccountCode: CODE.CASH,
        amount: input.amount,
        debtDate: input.fundingDate,
        notes: `قرض تمويلي رقم ${id}`,
        sourceType: 'funding',
        sourceId: id,
      });
    }
    return getRow(db, 'funding', id);
  });
}

export function voidFunding(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'funding', id);
    assertDateEditable(db, existing.funding_date);
    voidLinkedLiability(db, 'funding', id, reason);
    voidJournal(db, 'funding', id, reason);
    db.prepare(`UPDATE funding SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء عملية تمويل', id);
    return db.prepare('SELECT * FROM funding WHERE id = ?').get(id);
  });
}

export function fundingSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('funding_date', { from, to });
  const row = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total,
    COALESCE(SUM(CASE WHEN repayable = 1 THEN amount ELSE 0 END), 0) AS repayable_total,
    COALESCE(SUM(CASE WHEN repayable = 0 THEN amount ELSE 0 END), 0) AS non_repayable_total
    FROM funding WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  return {
    count: Number(row.count),
    total: Number(row.total),
    repayable_total: Number(row.repayable_total),
    non_repayable_total: Number(row.non_repayable_total),
  };
}
