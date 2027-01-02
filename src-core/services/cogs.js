import { CODE } from '../db/accounts.js';
import { withTransaction } from '../db/connection.js';
import { assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError, errors } from '../errors.js';
import { assertDateEditable, assertListLimit, dateRangeFilter, normalizeText } from './helpers.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { recomputeInventoryFromMovements } from './purchases.js';

const COGS_REFERENCE_TYPE = 'cogs_consumption';
const QTY_EPSILON = 1e-9;

/**
 * Validates consumption lines against current inventory quantities and
 * computes the exact cost of each line using weighted average cost.
 */
function validateLines(db, items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('EMPTY_ITEMS', 'يجب إضافة صنف واحد على الأقل لتسجيل الاستهلاك');
  }
  assertListLimit(items);
  const findById = db.prepare('SELECT * FROM inventory_items WHERE id = ?');
  const findByName = db.prepare('SELECT * FROM inventory_items WHERE name = ? COLLATE NOCASE');
  const merged = new Map();
  for (const item of items) {
    const id = Number(item.inventory_item_id ?? item.inventoryItemId);
    const name = normalizeText(item.item_name ?? item.itemName);
    const inv = id ? findById.get(id) : name ? findByName.get(name) : null;
    if (!inv) throw new AppError('INVALID_ITEM', 'الصنف المحدد غير موجود في المخزون');
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError('INVALID_QUANTITY', 'الكمية المستهلكة يجب أن تكون أكبر من صفر');
    }
    const available = Number(inv.quantity);
    const next = (merged.get(inv.id)?.quantity ?? 0) + quantity;
    if (next > available + QTY_EPSILON) {
      throw new AppError('INSUFFICIENT_INVENTORY', `الكمية المتوفرة من ${inv.name} هي ${available} فقط`);
    }
    const fullConsumption = Math.abs(next - available) <= QTY_EPSILON;
    const rawCost = Math.round(next * Number(inv.average_cost));
    const totalCost = Math.max(1, Math.min(fullConsumption ? Number(inv.total_value) : rawCost, Number(inv.total_value)));
    merged.set(inv.id, {
      inventoryItemId: inv.id,
      itemName: inv.name,
      quantity: next,
      unitCost: Number(inv.average_cost),
      totalCost,
    });
  }
  return [...merged.values()];
}

export function listCogsEntries(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('entry_date', { from, to });
  const entries = db.prepare(`SELECT * FROM cogs_entries
    WHERE is_voided = 0 ${range.sql} ORDER BY entry_date DESC, id DESC`).all(...range.params);
  const getLines = db.prepare('SELECT * FROM cogs_entry_lines WHERE cogs_entry_id = ? ORDER BY id');
  return entries.map((entry) => ({ ...entry, lines: getLines.all(entry.id) }));
}

/** Records material consumption: Dr COGS (501) / Cr Inventory (104), reducing stock. */
export function createCogsEntry(db, data) {
  const entryDate = assertValidDate(db, data.date ?? data.entry_date);
  const notes = normalizeText(data.notes);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_cogs_entry', data);
    if (idempotency?.existing) {
      const entry = db.prepare('SELECT * FROM cogs_entries WHERE id = ?').get(idempotency.existing.reference_id);
      return {
        ...entry,
        lines: db.prepare('SELECT * FROM cogs_entry_lines WHERE cogs_entry_id = ? ORDER BY id').all(entry.id),
      };
    }
    assertDateEditable(db, entryDate);
    const lines = validateLines(db, data.items);
    const totalCost = lines.reduce((s, l) => s + l.totalCost, 0);
    if (totalCost <= 0) throw errors.invalidAmount();

    const res = db.prepare(`INSERT INTO cogs_entries (entry_date, total_cost, notes)
      VALUES (?, ?, ?)`).run(entryDate, totalCost, notes);
    const entryId = Number(res.lastInsertRowid);

    const insertLine = db.prepare(`INSERT INTO cogs_entry_lines
      (cogs_entry_id, inventory_item_id, item_name, quantity, unit_cost, total_cost)
      VALUES (?, ?, ?, ?, ?, ?)`);
    const insertMovement = db.prepare(`INSERT INTO inventory_movements
      (inventory_item_id, cogs_entry_id, movement_type, quantity, unit_cost, total_cost, movement_date)
      VALUES (?, ?, 'consumption', ?, ?, ?, ?)`);
    for (const line of lines) {
      insertLine.run(entryId, line.inventoryItemId, line.itemName, line.quantity, line.unitCost, line.totalCost);
      insertMovement.run(line.inventoryItemId, entryId, line.quantity, line.unitCost, line.totalCost, entryDate);
    }

    postJournal(db, {
      entryDate,
      referenceType: COGS_REFERENCE_TYPE,
      referenceId: entryId,
      description: `تكلفة البضاعة المباعة / استهلاك المخزون${notes ? ` - ${notes}` : ''}`,
      lines: [
        { accountCode: CODE.COGS, debit: totalCost, credit: 0 },
        { accountCode: CODE.INVENTORY, debit: 0, credit: totalCost },
      ],
    });
    recomputeInventoryFromMovements(db);
    recordIdempotency(db, idempotency, { referenceType: 'cogs_consumption', referenceId: entryId });
    return listCogsEntries(db).find((e) => e.id === entryId);
  });
}

/** Voids a COGS entry, reversing its journal entry and restoring inventory quantities. */
export function voidCogsEntry(db, id, reason = '') {
  return withTransaction(db, () => {
    const entry = db.prepare('SELECT * FROM cogs_entries WHERE id = ? AND is_voided = 0').get(id);
    if (!entry) throw errors.notFound('قيد تكلفة البضاعة المباعة');
    assertDateEditable(db, entry.entry_date);
    voidJournal(db, COGS_REFERENCE_TYPE, entry.id, reason);
    db.prepare('DELETE FROM inventory_movements WHERE cogs_entry_id = ?').run(entry.id);
    recomputeInventoryFromMovements(db);
    db.prepare(`UPDATE cogs_entries SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(normalizeText(reason), entry.id);
    return { id: entry.id, voided: true };
  });
}
