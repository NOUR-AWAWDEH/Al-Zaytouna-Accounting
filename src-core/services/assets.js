import { CODE } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError } from '../errors.js';
import { assertDateEditable, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { createLinkedLiability, voidLinkedLiability } from './liability-link.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

// Fixed assets (account 105) are recorded in their own register so that
// equipment purchases never inflate inventory (104) or hit profit as an
// immediate expense. Acquisition types map to the credit side of the journal:
//   cash_purchase     Dr 105 / Cr 101 Cash
//   credit_purchase   Dr 105 / Cr 201 Accounts Payable (+ linked liability)
//   owner_contribution Dr 105 / Cr 301 Owner Capital (no cash movement)
const ACQUISITION_RULES = Object.freeze({
  cash_purchase: { creditAccount: CODE.CASH },
  credit_purchase: { creditAccount: CODE.PAYABLE },
  owner_contribution: { creditAccount: CODE.OWNER_CAPITAL },
});

export const ASSET_REFERENCE_TYPE = 'asset';
export const ASSET_SOURCE_TYPE = 'asset';

function resolveAcquisitionType(data) {
  const raw = data.acquisition_type ?? data.acquisitionType;
  if (raw) return raw;
  // Backward-compatible shorthand used by simple callers.
  const paymentMethod = data.payment_method ?? data.paymentMethod;
  if (paymentMethod === 'credit') return 'credit_purchase';
  if (paymentMethod === 'cash') return 'cash_purchase';
  return undefined;
}

function validateInput(db, data) {
  const assetDate = assertValidDate(db, data.date ?? data.asset_date);
  const cost = assertAmount(data.cost ?? data.amount);
  const assetName = normalizeText(data.asset_name ?? data.assetName ?? data.name);
  if (!assetName) throw new AppError('INVALID_ASSET_NAME', 'اسم الأصل مطلوب');
  if (assetName.length > 200) throw new AppError('INVALID_ASSET_NAME', 'اسم الأصل طويل جداً');
  const acquisitionType = resolveAcquisitionType(data);
  const rule = ACQUISITION_RULES[acquisitionType];
  if (!rule) throw new AppError('INVALID_ACQUISITION_TYPE', 'نوع اقتناء الأصل غير صالح');
  return {
    assetDate,
    assetName,
    supplier: normalizeText(data.supplier),
    cost,
    acquisitionType,
    creditAccount: rule.creditAccount,
    notes: normalizeText(data.notes),
  };
}

function assetLines(input) {
  return [
    { accountCode: CODE.EQUIPMENT, debit: input.cost, credit: 0, memo: input.assetName },
    { accountCode: input.creditAccount, debit: 0, credit: input.cost, memo: input.supplier || input.notes },
  ];
}

function assetDescription(input, edited = false) {
  const kind = input.acquisitionType === 'owner_contribution' ? 'مساهمة مالك عينية' : 'أصل ثابت';
  const suffix = edited ? ' (معدّل)' : '';
  return `${kind}${suffix}: ${input.assetName}`;
}

function linkCreditLiability(db, id, input) {
  if (input.acquisitionType !== 'credit_purchase') return;
  createLinkedLiability(db, {
    creditorName: input.supplier || 'مورد غير محدد',
    debtType: 'supplier',
    accountCode: CODE.PAYABLE,
    debitAccountCode: CODE.EQUIPMENT,
    amount: input.cost,
    debtDate: input.assetDate,
    notes: `أصل ثابت رقم ${id}`,
    sourceType: ASSET_SOURCE_TYPE,
    sourceId: id,
  });
}

export function listAssets(db, { from = null, to = null, acquisitionType = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('asset_date', { from, to });
  const params = [...range.params];
  let extra = includeVoided ? '' : 'AND is_voided = 0';
  if (acquisitionType) { extra += ' AND acquisition_type = ?'; params.push(acquisitionType); }
  return db.prepare(`SELECT * FROM fixed_assets WHERE 1=1 ${range.sql} ${extra} ORDER BY asset_date DESC, id DESC`).all(...params);
}

export function createAsset(db, data) {
  const input = validateInput(db, data);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_asset', data);
    if (idempotency?.existing) {
      return db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(idempotency.existing.reference_id);
    }
    assertDateEditable(db, input.assetDate);
    const res = db.prepare(`INSERT INTO fixed_assets
      (asset_date, asset_name, supplier, cost, acquisition_type, notes)
      VALUES (?, ?, ?, ?, ?, ?)`).run(
      input.assetDate, input.assetName, input.supplier, input.cost, input.acquisitionType, input.notes,
    );
    const id = Number(res.lastInsertRowid);
    postJournal(db, {
      entryDate: input.assetDate,
      referenceType: ASSET_REFERENCE_TYPE,
      referenceId: id,
      description: assetDescription(input),
      lines: assetLines(input),
    });
    linkCreditLiability(db, id, input);
    recordIdempotency(db, idempotency, { referenceType: 'asset', referenceId: id });
    return getRow(db, 'fixed_assets', id);
  });
}

export function updateAsset(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'fixed_assets', id);
    assertDateEditable(db, existing.asset_date);
    const input = validateInput(db, { ...existing, ...data });
    assertDateEditable(db, input.assetDate);
    voidLinkedLiability(db, ASSET_SOURCE_TYPE, id, 'تعديل عملية أصل ثابت');
    voidJournal(db, ASSET_REFERENCE_TYPE, id, 'تعديل عملية أصل ثابت');
    db.prepare(`UPDATE fixed_assets SET asset_date = ?, asset_name = ?, supplier = ?, cost = ?,
      acquisition_type = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(input.assetDate, input.assetName, input.supplier, input.cost, input.acquisitionType, input.notes, id);
    postJournal(db, {
      entryDate: input.assetDate,
      referenceType: ASSET_REFERENCE_TYPE,
      referenceId: id,
      description: assetDescription(input, true),
      lines: assetLines(input),
    });
    linkCreditLiability(db, id, input);
    return getRow(db, 'fixed_assets', id);
  });
}

export function voidAsset(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'fixed_assets', id);
    assertDateEditable(db, existing.asset_date);
    voidLinkedLiability(db, ASSET_SOURCE_TYPE, id, reason);
    voidJournal(db, ASSET_REFERENCE_TYPE, id, reason);
    db.prepare(`UPDATE fixed_assets SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء عملية أصل ثابت', id);
    return db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(id);
  });
}

export function assetsSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('asset_date', { from, to });
  const row = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(cost), 0) AS total,
    COALESCE(SUM(CASE WHEN acquisition_type = 'cash_purchase' THEN cost ELSE 0 END), 0) AS cash_total,
    COALESCE(SUM(CASE WHEN acquisition_type = 'credit_purchase' THEN cost ELSE 0 END), 0) AS credit_total,
    COALESCE(SUM(CASE WHEN acquisition_type = 'owner_contribution' THEN cost ELSE 0 END), 0) AS contribution_total
    FROM fixed_assets WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  return {
    count: Number(row.count),
    total: Number(row.total),
    cash_total: Number(row.cash_total),
    credit_total: Number(row.credit_total),
    contribution_total: Number(row.contribution_total),
  };
}
