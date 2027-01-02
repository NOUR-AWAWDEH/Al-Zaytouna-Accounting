import { CODE } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError } from '../errors.js';
import { assertDateEditable, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

function validateInput(db, data) {
  const saleDate = assertValidDate(db, data.date ?? data.sale_date);
  const amount = assertAmount(data.amount);
  const paymentMethod = data.payment_method ?? data.paymentMethod ?? 'cash';
  if (!['cash', 'credit'].includes(paymentMethod)) {
    throw new AppError('INVALID_PAYMENT_METHOD', 'طريقة الدفع يجب أن تكون نقدية أو بالآجل');
  }
  return {
    saleDate,
    amount,
    paymentMethod,
    productName: normalizeText(data.product_name ?? data.productName),
    notes: normalizeText(data.notes),
  };
}

function saleLines(amount, paymentMethod) {
  return [
    { accountCode: paymentMethod === 'cash' ? CODE.CASH : CODE.RECEIVABLE, debit: amount, credit: 0 },
    { accountCode: CODE.SALES_REVENUE, debit: 0, credit: amount },
  ];
}

export function listSales(db, { from = null, to = null, paymentMethod = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('sale_date', { from, to });
  const params = [...range.params];
  let extra = '';
  if (paymentMethod) { extra = 'AND payment_method = ?'; params.push(paymentMethod); }
  if (!includeVoided) extra += ' AND is_voided = 0';
  return db.prepare(`SELECT * FROM sales WHERE 1=1 ${range.sql} ${extra} ORDER BY sale_date DESC, id DESC`).all(...params);
}

export function createSale(db, data) {
  const input = validateInput(db, data);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_sale', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM sales WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, input.saleDate);
    const res = db.prepare(`INSERT INTO sales (sale_date, product_name, amount, payment_method, notes)
      VALUES (?, ?, ?, ?, ?)`).run(input.saleDate, input.productName, input.amount, input.paymentMethod, input.notes);
    const id = Number(res.lastInsertRowid);
    postJournal(db, {
      entryDate: input.saleDate,
      referenceType: 'sale',
      referenceId: id,
      description: input.paymentMethod === 'cash' ? 'بيع نقدي' : 'بيع بالآجل',
      lines: saleLines(input.amount, input.paymentMethod),
    });
    recordIdempotency(db, idempotency, { referenceType: 'sale', referenceId: id });
    return getRow(db, 'sales', id);
  });
}

export function updateSale(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'sales', id);
    assertDateEditable(db, existing.sale_date);
    const input = validateInput(db, { ...existing, ...data });
    assertDateEditable(db, input.saleDate);
    voidJournal(db, 'sale', id, 'تعديل عملية بيع');
    db.prepare(`UPDATE sales SET sale_date = ?, product_name = ?, amount = ?, payment_method = ?, notes = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(input.saleDate, input.productName, input.amount, input.paymentMethod, input.notes, id);
    postJournal(db, {
      entryDate: input.saleDate,
      referenceType: 'sale',
      referenceId: id,
      description: input.paymentMethod === 'cash' ? 'بيع نقدي (معدّل)' : 'بيع بالآجل (معدّل)',
      lines: saleLines(input.amount, input.paymentMethod),
    });
    return getRow(db, 'sales', id);
  });
}

export function voidSale(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'sales', id);
    assertDateEditable(db, existing.sale_date);
    voidJournal(db, 'sale', id, reason);
    db.prepare(`UPDATE sales SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء عملية بيع', id);
    return db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
  });
}

export function salesSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('sale_date', { from, to });
  const row = db.prepare(`SELECT
    COUNT(*) AS count,
    COALESCE(SUM(amount), 0) AS total,
    COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0) AS cash_total,
    COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN amount ELSE 0 END), 0) AS credit_total
    FROM sales WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  return {
    count: Number(row.count),
    total: Number(row.total),
    cash_total: Number(row.cash_total),
    credit_total: Number(row.credit_total),
  };
}
