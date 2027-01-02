import { CODE } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError, errors } from '../errors.js';
import { assertDateEditable, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

const DEBT_TYPE_CONFIG = Object.freeze({
  supplier: { creditAccount: CODE.PAYABLE, debitAccount: CODE.INVENTORY, label: 'دين مورد' },
  loan: { creditAccount: CODE.LOANS_PAYABLE, debitAccount: CODE.CASH, label: 'قرض' },
  repayable_funding: { creditAccount: CODE.LOANS_PAYABLE, debitAccount: CODE.CASH, label: 'تمويل قابل للرد' },
  accrued_expense: { creditAccount: CODE.ACCRUED_EXPENSE, debitAccount: CODE.OTHER_EXPENSE, label: 'مصروف مستحق' },
  other: { creditAccount: CODE.OTHER_LIABILITY, debitAccount: CODE.CASH, label: 'التزام آخر' },
});

function assertLiabilityAccount(db, code) {
  const account = db.prepare('SELECT code, type, is_active FROM accounts WHERE code = ?').get(code);
  if (!account || account.type !== 'liability' || !account.is_active) {
    throw new AppError('INVALID_LIABILITY_ACCOUNT', 'حساب الالتزام يجب أن يكون من حسابات الخصوم');
  }
  return account.code;
}

function assertDebitAccount(db, code) {
  const account = db.prepare('SELECT code, is_active FROM accounts WHERE code = ?').get(code);
  if (!account || !account.is_active) throw errors.invalidAccount(code);
  return account.code;
}

export function listLiabilities(db, { from = null, to = null, creditor = null, debtType = null, outstandingOnly = false, includeVoided = false } = {}) {
  const range = dateRangeFilter('debt_date', { from, to });
  const clauses = [];
  const params = [...range.params];
  if (!includeVoided) clauses.push('is_voided = 0');
  if (outstandingOnly) clauses.push('remaining_balance > 0');
  if (creditor) { clauses.push('creditor_name LIKE ?'); params.push(`%${creditor}%`); }
  if (debtType) { clauses.push('debt_type = ?'); params.push(debtType); }
  const where = clauses.length ? `AND ${clauses.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM liabilities WHERE 1=1 ${range.sql} ${where} ORDER BY debt_date DESC, id DESC`).all(...params);
}

export function createLiability(db, data) {
  const debtDate = assertValidDate(db, data.date ?? data.debt_date);
  const debtType = data.debt_type ?? data.debtType;
  const config = DEBT_TYPE_CONFIG[debtType];
  if (!config) throw new AppError('INVALID_DEBT_TYPE', 'نوع الالتزام غير صالح');
  const amount = assertAmount(data.original_amount ?? data.amount);
  const accountCode = assertLiabilityAccount(db, data.account_code ?? config.creditAccount);
  const debitAccountCode = assertDebitAccount(db, data.debit_account_code ?? config.debitAccount);
  const dueDate = data.due_date || null;
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw errors.invalidDate(dueDate);

  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_liability', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM liabilities WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, debtDate);
    const res = db.prepare(`INSERT INTO liabilities (
      creditor_name, debt_type, account_code, debit_account_code,
      original_amount, amount_paid, remaining_balance, debt_date, due_date, notes, source_type, source_id
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'manual', NULL)`).run(
      normalizeText(data.creditor_name ?? data.creditorName) || config.label,
      debtType, accountCode, debitAccountCode, amount, amount, debtDate, dueDate, normalizeText(data.notes),
    );
    const id = Number(res.lastInsertRowid);
    postJournal(db, {
      entryDate: debtDate,
      referenceType: 'liability',
      referenceId: id,
      description: `تسجيل التزام: ${normalizeText(data.creditor_name) || config.label}`,
      lines: [
        { accountCode: debitAccountCode, debit: amount, credit: 0, memo: normalizeText(data.notes) },
        { accountCode, debit: 0, credit: amount, memo: normalizeText(data.notes) },
      ],
    });
    recordIdempotency(db, idempotency, { referenceType: 'liability', referenceId: id });
    return getRow(db, 'liabilities', id);
  });
}

export function updateLiability(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'liabilities', id);
    if (existing.source_type && existing.source_type !== 'manual') {
      throw new AppError('LINKED_LIABILITY', 'هذا الالتزام مرتبط بعملية أخرى؛ عدّل العملية المصدرية بدلاً من ذلك');
    }
    assertDateEditable(db, existing.debt_date);
    if (existing.amount_paid > 0) throw errors.paidLiability();
    const debtDate = assertValidDate(db, data.date ?? data.debt_date ?? existing.debt_date);
    assertDateEditable(db, debtDate);
    const amount = assertAmount(data.original_amount ?? data.amount ?? existing.original_amount);
    const debtType = data.debt_type ?? existing.debt_type;
    const config = DEBT_TYPE_CONFIG[debtType];
    if (!config) throw new AppError('INVALID_DEBT_TYPE', 'نوع الالتزام غير صالح');
    const accountCode = assertLiabilityAccount(db, data.account_code ?? existing.account_code);
    const debitAccountCode = assertDebitAccount(db, data.debit_account_code ?? existing.debit_account_code);
    voidJournal(db, 'liability', id, 'تعديل التزام');
    db.prepare(`UPDATE liabilities SET creditor_name = ?, debt_type = ?, account_code = ?, debit_account_code = ?,
      original_amount = ?, remaining_balance = ?, debt_date = ?, due_date = ?, notes = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(
      normalizeText(data.creditor_name ?? existing.creditor_name), debtType, accountCode, debitAccountCode,
      amount, amount, debtDate, data.due_date ?? existing.due_date, normalizeText(data.notes ?? existing.notes), id,
    );
    postJournal(db, {
      entryDate: debtDate,
      referenceType: 'liability',
      referenceId: id,
      description: `تعديل التزام: ${normalizeText(data.creditor_name ?? existing.creditor_name)}`,
      lines: [
        { accountCode: debitAccountCode, debit: amount, credit: 0 },
        { accountCode, debit: 0, credit: amount },
      ],
    });
    return getRow(db, 'liabilities', id);
  });
}

export function voidLiability(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'liabilities', id);
    assertDateEditable(db, existing.debt_date);
    if (existing.amount_paid > 0) throw errors.paidLiability();
    if (existing.source_type && existing.source_type !== 'manual') {
      throw new AppError('LINKED_LIABILITY', 'هذا الالتزام مرتبط بعملية أخرى؛ ألغِ العملية المصدرية بدلاً من ذلك');
    }
    voidJournal(db, 'liability', id, reason);
    db.prepare(`UPDATE liabilities SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء التزام', id);
    return db.prepare('SELECT * FROM liabilities WHERE id = ?').get(id);
  });
}

export function listLiabilityPayments(db, liabilityId = null, { from = null, to = null } = {}) {
  const range = dateRangeFilter('payment_date', { from, to });
  const params = range.params;
  const extra = liabilityId ? 'AND liability_id = ?' : '';
  if (liabilityId) params.unshift(liabilityId);
  return db.prepare(`SELECT lp.*, l.creditor_name, l.debt_type
    FROM liability_payments lp JOIN liabilities l ON l.id = lp.liability_id
    WHERE lp.is_voided = 0 ${extra} ${range.sql} ORDER BY lp.payment_date DESC, lp.id DESC`).all(...params);
}

export function recordLiabilityPayment(db, data) {
  const liabilityId = Number(data.liability_id ?? data.liabilityId);
  const paymentDate = assertValidDate(db, data.date ?? data.payment_date);
  const amount = assertAmount(data.amount);
  const paymentMethod = data.payment_method ?? 'cash';
  if (!['cash', 'bank'].includes(paymentMethod)) {
    throw new AppError('INVALID_PAYMENT_METHOD', 'طريقة السداد يجب أن تكون نقدية أو عبر البنك');
  }
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'record_liability_payment', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM liability_payments WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, paymentDate);
    const liability = getRow(db, 'liabilities', liabilityId);
    if (amount > Number(liability.remaining_balance)) {
      throw new AppError('PAYMENT_EXCEEDS_DEBT', 'المبلغ المسدّد أكبر من الرصيد المتبقي للالتزام');
    }
    const res = db.prepare(`INSERT INTO liability_payments (liability_id, payment_date, amount, payment_method, notes)
      VALUES (?, ?, ?, ?, ?)`).run(liabilityId, paymentDate, amount, paymentMethod, normalizeText(data.notes));
    const paymentId = Number(res.lastInsertRowid);
    db.prepare(`UPDATE liabilities SET amount_paid = amount_paid + ?, remaining_balance = remaining_balance - ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(amount, amount, liabilityId);
    postJournal(db, {
      entryDate: paymentDate,
      referenceType: 'liability_payment',
      referenceId: paymentId,
      description: `سداد التزام: ${liability.creditor_name}`,
      lines: [
        { accountCode: liability.account_code, debit: amount, credit: 0, memo: normalizeText(data.notes) },
        { accountCode: paymentMethod === 'cash' ? CODE.CASH : CODE.BANK, debit: 0, credit: amount, memo: normalizeText(data.notes) },
      ],
    });
    recordIdempotency(db, idempotency, { referenceType: 'liability_payment', referenceId: paymentId });
    return db.prepare('SELECT * FROM liability_payments WHERE id = ?').get(paymentId);
  });
}

export function voidLiabilityPayment(db, paymentId, reason = '') {
  return withTransaction(db, () => {
    const payment = db.prepare('SELECT * FROM liability_payments WHERE id = ? AND is_voided = 0').get(paymentId);
    if (!payment) throw errors.notFound('عملية السداد');
    assertDateEditable(db, payment.payment_date);
    voidJournal(db, 'liability_payment', paymentId, reason);
    db.prepare(`UPDATE liability_payments SET is_voided = 1, void_reason = ? WHERE id = ?`)
      .run(reason || 'إلغاء سداد', paymentId);
    db.prepare(`UPDATE liabilities SET amount_paid = amount_paid - ?, remaining_balance = remaining_balance + ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(payment.amount, payment.amount, payment.liability_id);
    return db.prepare('SELECT * FROM liability_payments WHERE id = ?').get(paymentId);
  });
}

export function creditorStatement(db, creditorName, { from = null, to = null } = {}) {
  const liabilities = db.prepare(`SELECT * FROM liabilities
    WHERE is_voided = 0 AND creditor_name = ? ORDER BY debt_date, id`).all(creditorName);
  const ids = liabilities.map((l) => l.id);
  const payments = ids.length
    ? db.prepare(`SELECT lp.* FROM liability_payments lp
        JOIN liabilities l ON l.id = lp.liability_id
        WHERE lp.is_voided = 0 AND l.creditor_name = ? ORDER BY lp.payment_date, lp.id`).all(creditorName)
    : [];
  const totalDebt = liabilities.reduce((sum, l) => sum + Number(l.original_amount), 0);
  const totalPaid = payments.reduce((sum, p) => sum + Number(p.amount), 0);
  return {
    creditor_name: creditorName,
    liabilities,
    payments,
    total_debt: totalDebt,
    total_paid: totalPaid,
    remaining_balance: totalDebt - totalPaid,
  };
}

export function liabilitiesSummary(db) {
  const row = db.prepare(`SELECT COUNT(*) AS count,
    COALESCE(SUM(original_amount), 0) AS total_debt,
    COALESCE(SUM(amount_paid), 0) AS total_paid,
    COALESCE(SUM(remaining_balance), 0) AS remaining_balance
    FROM liabilities WHERE is_voided = 0`).get();
  return {
    count: Number(row.count),
    total_debt: Number(row.total_debt),
    total_paid: Number(row.total_paid),
    remaining_balance: Number(row.remaining_balance),
  };
}
