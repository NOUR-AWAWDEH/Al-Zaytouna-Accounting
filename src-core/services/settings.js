import { AppError } from '../errors.js';
import { getRawBalance, getTrialBalance, verifyAllJournalsBalanced } from '../accounting/journal.js';
import { getSetting, setSetting, withTransaction } from '../db/connection.js';
import { isIsoCalendarDate } from '../accounting/journal.js';
import { errors } from '../errors.js';
import { normalizeText } from './helpers.js';

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings ORDER BY key').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// Non-sensitive settings every authenticated role needs to render the UI
// (business name, accounting start date, currency, software name).
const PUBLIC_SETTING_KEYS = Object.freeze([
  'business_name', 'accounting_start_date', 'currency', 'software_name',
]);

export function getPublicSettings(db) {
  const placeholders = PUBLIC_SETTING_KEYS.map(() => '?').join(', ');
  const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`).all(...PUBLIC_SETTING_KEYS);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function updateSettings(db, updates = {}) {
  return withTransaction(db, () => {
    const allowed = ['business_name', 'accounting_start_date'];
    for (const [key, value] of Object.entries(updates)) {
      if (!allowed.includes(key)) continue;
      if (key === 'accounting_start_date') {
        if (!isIsoCalendarDate(value)) throw errors.invalidDate(value);
        // The owner may change the start date manually at any time, but it
        // must never be later than the first recorded entry: entries before
        // the start date would silently fall outside the accounting period.
        const earliest = db.prepare('SELECT MIN(entry_date) AS d FROM journal_entries').get().d;
        if (earliest && value > earliest) {
          throw new AppError('START_DATE_AFTER_FIRST_ENTRY', 'لا يمكن جعل تاريخ بداية النظام بعد تاريخ أول عملية مسجلة؛ اختر تاريخاً أقدم أو مساوياً لأول عملية');
        }
        setSetting(db, key, value);
      } else if (key === 'business_name') {
        const name = normalizeText(value);
        if (!name) throw new AppError('INVALID_BUSINESS_NAME', 'اسم المؤسسة مطلوب');
        setSetting(db, key, name);
      }
    }
    return getSettings(db);
  });
}

export function getAccounts(db, asOfDate = null) {
  const tb = getTrialBalance(db, asOfDate);
  return tb.map((a) => ({ ...a, normal_balance: a.balance }));
}

export function getJournalEntries(db, { from = null, to = null, accountCode = null } = {}) {
  const clauses = [];
  const params = [];
  if (from) { clauses.push('je.entry_date >= ?'); params.push(from); }
  if (to) { clauses.push('je.entry_date <= ?'); params.push(to); }
  if (accountCode) { clauses.push('jl.account_code = ?'); params.push(accountCode); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const entries = db.prepare(`SELECT je.* FROM journal_entries je
    JOIN journal_entry_lines jl ON jl.entry_id = je.id ${where}
    GROUP BY je.id ORDER BY je.entry_date DESC, je.id DESC`).all(...params);
  const getLines = db.prepare(`SELECT jl.*, a.name_ar AS account_name_ar
    FROM journal_entry_lines jl JOIN accounts a ON a.code = jl.account_code
    WHERE jl.entry_id = ? ORDER BY jl.id`);
  return entries.map((e) => ({ ...e, lines: getLines.all(e.id), is_voided: Boolean(e.is_voided) }));
}

/** Adds a user-defined subaccount; main system accounts are immutable. */
export function addSubaccount(db, { code, name_ar, type, parent_code }) {
  const trimmedCode = String(code ?? '').trim();
  const name = normalizeText(name_ar);
  if (!/^\d{3,6}$/.test(trimmedCode)) {
    throw new AppError('INVALID_ACCOUNT_CODE', 'رقم الحساب يجب أن يتكون من 3 إلى 6 أرقام');
  }
  if (!name) throw new AppError('INVALID_ACCOUNT_NAME', 'اسم الحساب بالعربية مطلوب');
  if (!['asset', 'liability', 'equity', 'revenue', 'expense'].includes(type)) {
    throw new AppError('INVALID_ACCOUNT_TYPE', 'نوع الحساب غير صالح');
  }
  return withTransaction(db, () => {
    const parent = db.prepare('SELECT * FROM accounts WHERE code = ?').get(parent_code);
    if (!parent) throw new AppError('INVALID_PARENT', 'الحساب الرئيسي غير موجود');
    if (parent.type !== type) throw new AppError('PARENT_TYPE_MISMATCH', 'نوع الحساب الفرعي يجب أن يطابق الحساب الرئيسي');
    db.prepare(`INSERT INTO accounts (code, name_ar, name_en, type, parent_code, is_system, is_active)
      VALUES (?, ?, ?, ?, ?, 0, 1)`).run(trimmedCode, name, name, type, parent_code);
    return db.prepare('SELECT * FROM accounts WHERE code = ?').get(trimmedCode);
  });
}

export function getSystemStatus(db) {
  return {
    settings: getSettings(db),
    journal_check: verifyAllJournalsBalanced(db),
    cash_balance: getRawBalance(db, '101'),
  };
}

export { getSetting };
