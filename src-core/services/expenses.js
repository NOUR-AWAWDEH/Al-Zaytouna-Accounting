import { CODE, EXPENSE_CATEGORY_ACCOUNT } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError } from '../errors.js';
import { assertDateEditable, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { createLinkedLiability, voidLinkedLiability } from './liability-link.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

function validateInput(db, data) {
  const expenseDate = assertValidDate(db, data.date ?? data.expense_date);
  const category = data.category;
  if (!EXPENSE_CATEGORY_ACCOUNT[category]) {
    throw new AppError('INVALID_CATEGORY', 'تصنيف المصروف غير صالح');
  }
  const amount = assertAmount(data.amount);
  const paymentMethod = data.payment_method ?? data.paymentMethod ?? 'cash';
  if (!['cash', 'credit'].includes(paymentMethod)) {
    throw new AppError('INVALID_PAYMENT_METHOD', 'طريقة الدفع يجب أن تكون نقدية أو بالآجل');
  }
  return {
    expenseDate,
    category,
    amount,
    paymentMethod,
    description: normalizeText(data.description),
    notes: normalizeText(data.notes),
  };
}

function expenseLines(input) {
  return [
    { accountCode: EXPENSE_CATEGORY_ACCOUNT[input.category], debit: input.amount, credit: 0, memo: input.description },
    { accountCode: input.paymentMethod === 'cash' ? CODE.CASH : CODE.ACCRUED_EXPENSE, debit: 0, credit: input.amount, memo: input.description },
  ];
}

export function listExpenses(db, { from = null, to = null, category = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('expense_date', { from, to });
  const params = [...range.params];
  let extra = includeVoided ? '' : 'AND is_voided = 0';
  if (category) { extra += ' AND category = ?'; params.push(category); }
  return db.prepare(`SELECT * FROM expenses WHERE 1=1 ${range.sql} ${extra} ORDER BY expense_date DESC, id DESC`).all(...params);
}

export function createExpense(db, data) {
  const input = validateInput(db, data);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_expense', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM expenses WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, input.expenseDate);
    const res = db.prepare(`INSERT INTO expenses
      (expense_date, category, amount, payment_method, description, notes)
      VALUES (?, ?, ?, ?, ?, ?)`).run(input.expenseDate, input.category, input.amount, input.paymentMethod, input.description, input.notes);
    const id = Number(res.lastInsertRowid);
    postJournal(db, {
      entryDate: input.expenseDate,
      referenceType: 'expense',
      referenceId: id,
      description: `مصروف تشغيل: ${input.description || input.category}`,
      lines: expenseLines(input),
    });
    if (input.paymentMethod === 'credit') {
      createLinkedLiability(db, {
        creditorName: input.description || 'مصروف مستحق',
        debtType: 'accrued_expense',
        accountCode: CODE.ACCRUED_EXPENSE,
        debitAccountCode: EXPENSE_CATEGORY_ACCOUNT[input.category],
        amount: input.amount,
        debtDate: input.expenseDate,
        notes: `مصروف بالآجل رقم ${id}`,
        sourceType: 'expense',
        sourceId: id,
      });
    }
    recordIdempotency(db, idempotency, { referenceType: 'expense', referenceId: id });
    return getRow(db, 'expenses', id);
  });
}

export function updateExpense(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'expenses', id);
    assertDateEditable(db, existing.expense_date);
    const input = validateInput(db, { ...existing, ...data });
    assertDateEditable(db, input.expenseDate);
    voidLinkedLiability(db, 'expense', id, 'تعديل مصروف');
    voidJournal(db, 'expense', id, 'تعديل مصروف');
    db.prepare(`UPDATE expenses SET expense_date = ?, category = ?, amount = ?, payment_method = ?,
      description = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(input.expenseDate, input.category, input.amount, input.paymentMethod, input.description, input.notes, id);
    postJournal(db, {
      entryDate: input.expenseDate,
      referenceType: 'expense',
      referenceId: id,
      description: `مصروف تشغيل (معدّل): ${input.description || input.category}`,
      lines: expenseLines(input),
    });
    if (input.paymentMethod === 'credit') {
      createLinkedLiability(db, {
        creditorName: input.description || 'مصروف مستحق',
        debtType: 'accrued_expense',
        accountCode: CODE.ACCRUED_EXPENSE,
        debitAccountCode: EXPENSE_CATEGORY_ACCOUNT[input.category],
        amount: input.amount,
        debtDate: input.expenseDate,
        notes: `مصروف بالآجل رقم ${id}`,
        sourceType: 'expense',
        sourceId: id,
      });
    }
    return getRow(db, 'expenses', id);
  });
}

export function voidExpense(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'expenses', id);
    assertDateEditable(db, existing.expense_date);
    voidLinkedLiability(db, 'expense', id, reason);
    voidJournal(db, 'expense', id, reason);
    db.prepare(`UPDATE expenses SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء مصروف', id);
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  });
}

export function expensesSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('expense_date', { from, to });
  const row = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total,
    COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0) AS cash_total,
    COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN amount ELSE 0 END), 0) AS credit_total
    FROM expenses WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  return { count: Number(row.count), total: Number(row.total), cash_total: Number(row.cash_total), credit_total: Number(row.credit_total) };
}
