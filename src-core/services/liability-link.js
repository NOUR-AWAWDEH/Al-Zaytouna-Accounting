import { errors } from '../errors.js';
import { normalizeText } from './helpers.js';

/**
 * Creates a subsidiary liability record for a credit purchase, credit expense,
 * or repayable funding. The balanced journal entry is posted by the source
 * transaction itself — posting another one here would double-count amounts.
 */
export function createLinkedLiability(db, {
  creditorName, debtType, accountCode, debitAccountCode, amount,
  debtDate, dueDate = null, notes = '', sourceType, sourceId,
}) {
  const res = db.prepare(`INSERT INTO liabilities (
    creditor_name, debt_type, account_code, debit_account_code,
    original_amount, amount_paid, remaining_balance, debt_date, due_date, notes,
    source_type, source_id
  ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`).run(
    normalizeText(creditorName) || 'دائن غير محدد',
    debtType, accountCode, debitAccountCode, amount, amount, debtDate, dueDate,
    normalizeText(notes), sourceType, sourceId,
  );
  return Number(res.lastInsertRowid);
}

/** Voids a source-linked liability (only when no payment has been applied). */
export function voidLinkedLiability(db, sourceType, sourceId, reason = '') {
  const row = db.prepare(`SELECT * FROM liabilities
    WHERE source_type = ? AND source_id = ? AND is_voided = 0`).get(sourceType, sourceId);
  if (!row) return false;
  if (row.amount_paid > 0) throw errors.paidLiability();
  db.prepare(`UPDATE liabilities SET is_voided = 1, void_reason = ?,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
    .run(reason || 'إلغاء العملية المصدرية', row.id);
  return true;
}
