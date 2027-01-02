import { CODE } from '../db/accounts.js';
import { assertAmount, assertValidDate, postJournal, voidJournal } from '../accounting/journal.js';
import { AppError, errors } from '../errors.js';
import { assertDateEditable, assertListLimit, dateRangeFilter, getRow, normalizeText } from './helpers.js';
import { createLinkedLiability, voidLinkedLiability } from './liability-link.js';
import { beginIdempotentCreate, recordIdempotency } from './idempotency.js';
import { withTransaction } from '../db/connection.js';

function validateItems(items, declaredTotal = null) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('EMPTY_ITEMS', 'يجب إضافة صنف واحد على الأقل إلى المشتريات');
  }
  assertListLimit(items);
  const parsed = items.map((item) => {
    const name = normalizeText(item.item_name ?? item.itemName);
    if (!name) throw new AppError('INVALID_ITEM', 'اسم الصنف مطلوب');
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new AppError('INVALID_QUANTITY', 'الكمية يجب أن تكون أكبر من صفر');
    const unitPrice = assertAmount(item.unit_price ?? item.unitPrice);
    const lineTotal = Math.round(quantity * unitPrice);
    if (lineTotal <= 0) throw errors.invalidAmount();
    return { name, quantity, unitPrice, lineTotal };
  });
  const totalAmount = parsed.reduce((sum, i) => sum + i.lineTotal, 0);
  if (declaredTotal !== null && declaredTotal !== undefined && Number(declaredTotal) !== totalAmount) {
    throw new AppError('TOTAL_MISMATCH', 'مجموع الأصناف لا يطابق الإجمالي المدخل');
  }
  return { items: parsed, totalAmount };
}

function validateInput(db, data) {
  const purchaseDate = assertValidDate(db, data.date ?? data.purchase_date);
  const paymentMethod = data.payment_method ?? data.paymentMethod ?? 'cash';
  if (!['cash', 'credit'].includes(paymentMethod)) {
    throw new AppError('INVALID_PAYMENT_METHOD', 'طريقة الدفع يجب أن تكون نقدية أو بالآجل');
  }
  const { items, totalAmount } = validateItems(data.items, data.total_amount ?? data.totalAmount);
  return {
    purchaseDate,
    supplier: normalizeText(data.supplier),
    paymentMethod,
    items,
    totalAmount,
    notes: normalizeText(data.notes),
  };
}

function insertPurchaseItems(db, purchaseId, items, purchaseDate) {
  const insertItem = db.prepare(`INSERT INTO purchase_items
    (purchase_id, item_name, quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?)`);
  const findItem = db.prepare('SELECT id, quantity, average_cost, total_value FROM inventory_items WHERE name = ? COLLATE NOCASE');
  const insertInventory = db.prepare(`INSERT INTO inventory_items (name, quantity, average_cost, total_value)
    VALUES (?, ?, ?, ?)`);
  const updateInventory = db.prepare(`UPDATE inventory_items
    SET quantity = ?, average_cost = ?, total_value = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`);
  const insertMovement = db.prepare(`INSERT INTO inventory_movements
    (inventory_item_id, purchase_item_id, movement_type, quantity, unit_cost, total_cost, movement_date)
    VALUES (?, ?, 'purchase_in', ?, ?, ?, ?)`);

  for (const item of items) {
    const itemRes = insertItem.run(purchaseId, item.name, item.quantity, item.unitPrice, item.lineTotal);
    const purchaseItemId = Number(itemRes.lastInsertRowid);
    let inv = findItem.get(item.name);
    if (!inv) {
      const invRes = insertInventory.run(item.name, item.quantity, item.unitPrice, item.lineTotal);
      inv = { id: Number(invRes.lastInsertRowid), quantity: item.quantity, average_cost: item.unitPrice, total_value: item.lineTotal };
    } else {
      // Keep exact accumulated cost in total_value; average_cost is only a display rounding.
      const newQty = Number(inv.quantity) + item.quantity;
      const newTotalValue = Number(inv.total_value) + item.lineTotal;
      const newAvg = Math.round(newTotalValue / newQty);
      updateInventory.run(newQty, newAvg, newTotalValue, inv.id);
    }
    insertMovement.run(inv.id, purchaseItemId, item.quantity, item.unitPrice, item.lineTotal, purchaseDate);
  }
}

/** Recomputes inventory item quantities and weighted average costs from active movements. */
export function recomputeInventoryFromMovements(db) {
  db.prepare(`UPDATE inventory_items SET quantity = 0, average_cost = 0, total_value = 0,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run();
  const rows = db.prepare(`SELECT inventory_item_id,
      SUM(CASE WHEN movement_type = 'purchase_in' THEN quantity ELSE -quantity END) AS qty,
      SUM(CASE WHEN movement_type = 'purchase_in' THEN total_cost ELSE -total_cost END) AS cost
    FROM inventory_movements GROUP BY inventory_item_id`).all();
  const update = db.prepare(`UPDATE inventory_items
    SET quantity = ?, average_cost = ?, total_value = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`);
  for (const row of rows) {
    const qty = Number(row.qty);
    const exactCost = Number(row.cost);
    const avg = qty > 0 ? Math.round(exactCost / qty) : 0;
    update.run(qty, avg, exactCost, row.inventory_item_id);
  }
}

function reversePurchaseInventory(db, purchaseId) {
  db.prepare(`DELETE FROM inventory_movements
    WHERE purchase_item_id IN (SELECT id FROM purchase_items WHERE purchase_id = ?)`).run(purchaseId);
  db.prepare('DELETE FROM purchase_items WHERE purchase_id = ?').run(purchaseId);
  recomputeInventoryFromMovements(db);
}

export function listPurchases(db, { from = null, to = null, supplier = null, includeVoided = false } = {}) {
  const range = dateRangeFilter('purchase_date', { from, to });
  const params = [...range.params];
  let extra = includeVoided ? '' : 'AND is_voided = 0';
  if (supplier) { extra += ' AND supplier LIKE ?'; params.push(`%${supplier}%`); }
  const purchases = db.prepare(`SELECT * FROM purchases WHERE 1=1 ${range.sql} ${extra}
    ORDER BY purchase_date DESC, id DESC`).all(...params);
  const getItems = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY id');
  return purchases.map((p) => ({ ...p, items: getItems.all(p.id) }));
}

export function createPurchase(db, data) {
  const input = validateInput(db, data);
  return withTransaction(db, () => {
    const idempotency = beginIdempotentCreate(db, 'create_purchase', data);
    if (idempotency?.existing) {
      return listPurchases(db, { includeVoided: true }).find((p) => p.id === idempotency.existing.reference_id);
    }
    assertDateEditable(db, input.purchaseDate);
    const res = db.prepare(`INSERT INTO purchases
      (purchase_date, supplier, payment_method, total_amount, notes)
      VALUES (?, ?, ?, ?, ?)`).run(input.purchaseDate, input.supplier, input.paymentMethod, input.totalAmount, input.notes);
    const id = Number(res.lastInsertRowid);
    insertPurchaseItems(db, id, input.items, input.purchaseDate);
    postJournal(db, {
      entryDate: input.purchaseDate,
      referenceType: 'purchase',
      referenceId: id,
      description: `مشتريات${input.supplier ? ` من ${input.supplier}` : ''}`,
      lines: [
        { accountCode: CODE.INVENTORY, debit: input.totalAmount, credit: 0 },
        { accountCode: input.paymentMethod === 'cash' ? CODE.CASH : CODE.PAYABLE, debit: 0, credit: input.totalAmount },
      ],
    });
    if (input.paymentMethod === 'credit') {
      createLinkedLiability(db, {
        creditorName: input.supplier || 'مورد غير محدد',
        debtType: 'supplier',
        accountCode: CODE.PAYABLE,
        debitAccountCode: CODE.INVENTORY,
        amount: input.totalAmount,
        debtDate: input.purchaseDate,
        notes: `ذمة مشتريات رقم ${id}`,
        sourceType: 'purchase',
        sourceId: id,
      });
    }
    recordIdempotency(db, idempotency, { referenceType: 'purchase', referenceId: id });
    return listPurchases(db).find((p) => p.id === id);
  });
}

export function updatePurchase(db, id, data) {
  return withTransaction(db, () => {
    const existing = getRow(db, 'purchases', id);
    assertDateEditable(db, existing.purchase_date);
    const existingItems = data.items ?? db.prepare('SELECT item_name, quantity, unit_price FROM purchase_items WHERE purchase_id = ? ORDER BY id').all(id);
    const input = validateInput(db, { ...existing, items: existingItems, ...data });
    assertDateEditable(db, input.purchaseDate);
    voidLinkedLiability(db, 'purchase', id, 'تعديل عملية شراء');
    voidJournal(db, 'purchase', id, 'تعديل عملية شراء');
    reversePurchaseInventory(db, id);
    db.prepare(`UPDATE purchases SET purchase_date = ?, supplier = ?, payment_method = ?,
      total_amount = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(input.purchaseDate, input.supplier, input.paymentMethod, input.totalAmount, input.notes, id);
    insertPurchaseItems(db, id, input.items, input.purchaseDate);
    postJournal(db, {
      entryDate: input.purchaseDate,
      referenceType: 'purchase',
      referenceId: id,
      description: `مشتريات (معدّلة)${input.supplier ? ` من ${input.supplier}` : ''}`,
      lines: [
        { accountCode: CODE.INVENTORY, debit: input.totalAmount, credit: 0 },
        { accountCode: input.paymentMethod === 'cash' ? CODE.CASH : CODE.PAYABLE, debit: 0, credit: input.totalAmount },
      ],
    });
    if (input.paymentMethod === 'credit') {
      createLinkedLiability(db, {
        creditorName: input.supplier || 'مورد غير محدد',
        debtType: 'supplier',
        accountCode: CODE.PAYABLE,
        debitAccountCode: CODE.INVENTORY,
        amount: input.totalAmount,
        debtDate: input.purchaseDate,
        notes: `ذمة مشتريات رقم ${id}`,
        sourceType: 'purchase',
        sourceId: id,
      });
    }
    return listPurchases(db).find((p) => p.id === id);
  });
}

export function voidPurchase(db, id, reason = '') {
  return withTransaction(db, () => {
    const existing = getRow(db, 'purchases', id);
    assertDateEditable(db, existing.purchase_date);
    voidLinkedLiability(db, 'purchase', id, reason);
    voidJournal(db, 'purchase', id, reason);
    reversePurchaseInventory(db, id);
    db.prepare(`UPDATE purchases SET is_voided = 1, void_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(reason || 'إلغاء عملية شراء', id);
    return db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
  });
}

export function listInventory(db) {
  return db.prepare('SELECT * FROM inventory_items ORDER BY name').all();
}

export function purchasesSummary(db, { from = null, to = null } = {}) {
  const range = dateRangeFilter('purchase_date', { from, to });
  const row = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total,
    COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total_amount ELSE 0 END), 0) AS cash_total,
    COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN total_amount ELSE 0 END), 0) AS credit_total
    FROM purchases WHERE is_voided = 0 ${range.sql}`).get(...range.params);
  return { count: Number(row.count), total: Number(row.total), cash_total: Number(row.cash_total), credit_total: Number(row.credit_total) };
}
