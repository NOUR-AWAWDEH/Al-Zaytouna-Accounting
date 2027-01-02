import { CODE, WASTAGE_CATEGORY_AR } from '../db/accounts.js';
import { withTransaction } from '../db/connection.js';
import { assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError, errors } from '../errors.js';
import { assertDateEditable, assertListLimit, dateRangeFilter, normalizeText } from './helpers.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { recomputeInventoryFromMovements } from './purchases.js';

const WASTAGE_REFERENCE_TYPE = 'wastage';
const QTY_EPSILON = 1e-9;

function assertCategory(category) {
  if (!WASTAGE_CATEGORY_AR[category]) {
    throw new AppError('INVALID_CATEGORY', 'سبب الهالك غير صالح');
  }
  return category;
}

/** Estimated unit costs (reporting only) may be zero; journaled costs may not be negative. */
function optionalCostAgorots(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (!Number.isInteger(value) || value < 0) throw errors.invalidAmount();
  return value;
}

/**
 * Validates wastage lines. Inventory-linked lines are merged per item, checked
 * against available stock, and costed at weighted average cost (same rule as
 * COGS consumption). Finished-product lines (no inventory item) are validated
 * for quantity/name only: their cost fields stay 0 in the journals and any
 * estimated unit cost is kept for reporting.
 */
function validateLines(db, items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('EMPTY_ITEMS', 'يجب إضافة صنف واحد على الأقل لتسجيل الهالك');
  }
  assertListLimit(items);
  const findById = db.prepare('SELECT * FROM inventory_items WHERE id = ?');
  const findByName = db.prepare('SELECT * FROM inventory_items WHERE name = ? COLLATE NOCASE');
  const mergedLinked = new Map();
  const finished = [];

  for (const item of items) {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError('INVALID_QUANTITY', 'كمية الهالك يجب أن تكون أكبر من صفر');
    }
    const unitName = normalizeText(item.unit_name ?? item.unitName ?? item.unit);
    const id = Number(item.inventory_item_id ?? item.inventoryItemId);
    const name = normalizeText(item.item_name ?? item.itemName);
    const inv = id ? findById.get(id) : name ? findByName.get(name) : null;

    if (inv) {
      const available = Number(inv.quantity);
      const next = (mergedLinked.get(inv.id)?.quantity ?? 0) + quantity;
      if (next > available + QTY_EPSILON) {
        throw new AppError('INSUFFICIENT_INVENTORY', `الكمية المتوفرة من ${inv.name} هي ${available} فقط`);
      }
      const totalValue = Number(inv.total_value);
      const fullConsumption = Math.abs(next - available) <= QTY_EPSILON;
      const rawCost = Math.round(next * Number(inv.average_cost));
      const totalCost = totalValue <= 0 ? 0 : Math.max(1, Math.min(fullConsumption ? totalValue : rawCost, totalValue));
      mergedLinked.set(inv.id, {
        inventoryItemId: inv.id,
        itemName: inv.name,
        unitName: mergedLinked.get(inv.id)?.unitName || unitName,
        quantity: next,
        unitCost: Number(inv.average_cost),
        totalCost,
        estimatedUnitCost: 0,
      });
    } else if (id) {
      throw new AppError('INVALID_ITEM', 'الصنف المحدد غير موجود في المخزون');
    } else {
      if (!name) throw new AppError('INVALID_ITEM', 'اسم الصنف مطلوب لتسجيل هالك منتج جاهز غير مخزّن');
      const estimatedUnitCost = optionalCostAgorots(item.estimated_unit_cost ?? item.estimatedUnitCost);
      finished.push({
        inventoryItemId: null,
        itemName: name,
        unitName,
        quantity,
        unitCost: 0,
        totalCost: 0,
        estimatedUnitCost,
        estimatedTotal: Math.round(quantity * estimatedUnitCost),
      });
    }
  }
  return [...mergedLinked.values(), ...finished].map((line) => ({
    ...line,
    estimatedTotal: line.inventoryItemId ? 0 : line.estimatedTotal,
  }));
}

export function listWastageEntries(db, { from = null, to = null, category = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('waste_date', { from, to });
  const params = [...range.params];
  let extra = includeVoided ? '' : 'AND is_voided = 0';
  if (category) {
    assertCategory(category);
    extra += ' AND category = ?';
    params.push(category);
  }
  const entries = db.prepare(`SELECT * FROM wastage_entries
    WHERE 1=1 ${range.sql} ${extra} ORDER BY waste_date DESC, id DESC`).all(...params);
  const getLines = db.prepare('SELECT * FROM wastage_entry_lines WHERE wastage_entry_id = ? ORDER BY id');
  return entries.map((entry) => ({ ...entry, lines: getLines.all(entry.id) }));
}

/**
 * Records wastage: Dr Wastage Expense (514) / Cr Inventory (104) for the
 * inventory-linked portion, reducing stock. Finished-product lines are
 * tracked by quantity (with an optional estimated value) without a journal.
 */
export function createWastageEntry(db, data) {
  const wasteDate = assertValidDate(db, data.date ?? data.waste_date);
  const category = assertCategory(data.category);
  const notes = normalizeText(data.notes);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_wastage_entry', data);
    if (idempotency?.existing) {
      return listWastageEntries(db, { includeVoided: true }).find((e) => e.id === idempotency.existing.reference_id);
    }
    assertDateEditable(db, wasteDate);
    const lines = validateLines(db, data.items ?? data.lines);
    const totalCost = lines.reduce((s, l) => s + l.totalCost, 0);
    const estimatedTotal = lines.reduce((s, l) => s + l.estimatedTotal, 0);

    const res = db.prepare(`INSERT INTO wastage_entries
      (waste_date, category, total_cost, estimated_total, notes) VALUES (?, ?, ?, ?, ?)`)
      .run(wasteDate, category, totalCost, estimatedTotal, notes);
    const entryId = Number(res.lastInsertRowid);

    const insertLine = db.prepare(`INSERT INTO wastage_entry_lines
      (wastage_entry_id, inventory_item_id, item_name, unit_name, quantity, unit_cost, total_cost, estimated_unit_cost)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertMovement = db.prepare(`INSERT INTO inventory_movements
      (inventory_item_id, wastage_entry_id, movement_type, quantity, unit_cost, total_cost, movement_date)
      VALUES (?, ?, 'wastage', ?, ?, ?, ?)`);
    for (const line of lines) {
      insertLine.run(entryId, line.inventoryItemId, line.itemName, line.unitName,
        line.quantity, line.unitCost, line.totalCost, line.estimatedUnitCost);
      if (line.inventoryItemId) {
        insertMovement.run(line.inventoryItemId, entryId, line.quantity, line.unitCost, line.totalCost, wasteDate);
      }
    }

    if (totalCost > 0) {
      postJournal(db, {
        entryDate: wasteDate,
        referenceType: WASTAGE_REFERENCE_TYPE,
        referenceId: entryId,
        description: `هالك وفاقد: ${WASTAGE_CATEGORY_AR[category]}${notes ? ` - ${notes}` : ''}`,
        lines: [
          { accountCode: CODE.WASTAGE, debit: totalCost, credit: 0 },
          { accountCode: CODE.INVENTORY, debit: 0, credit: totalCost },
        ],
      });
    }
    recomputeInventoryFromMovements(db);
    recordIdempotency(db, idempotency, { referenceType: 'wastage', referenceId: entryId });
    return listWastageEntries(db).find((e) => e.id === entryId);
  });
}

/** Voids a wastage entry, reversing its journal (if any) and restoring inventory quantities. */
export function voidWastageEntry(db, id, reason = '') {
  return withTransaction(db, () => {
    const entry = db.prepare('SELECT * FROM wastage_entries WHERE id = ? AND is_voided = 0').get(id);
    if (!entry) throw errors.notFound('عملية الهالك');
    assertDateEditable(db, entry.waste_date);
    if (Number(entry.total_cost) > 0) {
      voidJournal(db, WASTAGE_REFERENCE_TYPE, entry.id, reason);
    }
    db.prepare('DELETE FROM inventory_movements WHERE wastage_entry_id = ?').run(entry.id);
    recomputeInventoryFromMovements(db);
    db.prepare(`UPDATE wastage_entries SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(normalizeText(reason), entry.id);
    return { id: entry.id, voided: true };
  });
}

export function wastageSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('waste_date', { from, to });
  const row = db.prepare(`SELECT COUNT(*) AS count,
    COALESCE(SUM(total_cost), 0) AS total_cost,
    COALESCE(SUM(estimated_total), 0) AS estimated_total
    FROM wastage_entries WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  const byCategory = db.prepare(`SELECT category, COUNT(*) AS count,
    COALESCE(SUM(total_cost), 0) AS total_cost,
    COALESCE(SUM(estimated_total), 0) AS estimated_total
    FROM wastage_entries WHERE is_voided = 0 ${range.sql}
    GROUP BY category ORDER BY total_cost DESC`).all(...range.params);
  return {
    count: Number(row.count),
    total_cost: Number(row.total_cost),
    total: Number(row.total_cost),
    estimated_total: Number(row.estimated_total),
    by_category: byCategory.map((r) => ({ ...r, count: Number(r.count), total_cost: Number(r.total_cost), estimated_total: Number(r.estimated_total) })),
  };
}
