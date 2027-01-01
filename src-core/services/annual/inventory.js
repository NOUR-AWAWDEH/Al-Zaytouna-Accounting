import { getRawBalance } from '../../accounting/journal.js';
import { CODE } from '../../db/accounts.js';
import { buildAnnualReport, dayBefore, kpi, section, sum } from './context.js';

export const PHYSICAL_STATUS_AR = 'غير متوفر — لا يوجد جرد فعلي مسجل';

/** Historical book-value inventory reconstructed from dated movements up to asOfDate. */
export function historicalInventoryValuation(db, asOfDate) {
  return db.prepare(`SELECT * FROM (
      SELECT im.inventory_item_id AS item_id, ii.name,
        COALESCE(SUM(CASE WHEN im.movement_type = 'purchase_in' THEN im.quantity ELSE -im.quantity END), 0) AS quantity,
        COALESCE(SUM(CASE WHEN im.movement_type = 'purchase_in' THEN im.total_cost ELSE -im.total_cost END), 0) AS book_value
      FROM inventory_movements im
      JOIN inventory_items ii ON ii.id = im.inventory_item_id
      WHERE im.movement_date <= ?
      GROUP BY im.inventory_item_id, ii.name
    ) WHERE quantity <> 0 OR book_value <> 0
    ORDER BY name`).all(asOfDate).map((row) => ({
    item_id: row.item_id,
    name: row.name,
    quantity: Number(row.quantity),
    book_value: Number(row.book_value),
  }));
}

function movementTotals(db, from, to) {
  const rows = db.prepare(`SELECT movement_type, COALESCE(SUM(total_cost), 0) AS total
    FROM inventory_movements
    WHERE movement_date >= ? AND movement_date <= ?
    GROUP BY movement_type`).all(from, to);
  const byType = Object.fromEntries(rows.map((r) => [r.movement_type, Number(r.total)]));
  return {
    purchase_in: byType.purchase_in ?? 0,
    consumption: byType.consumption ?? 0,
    wastage: byType.wastage ?? 0,
    adjustment: byType.adjustment ?? 0,
  };
}

export function generateYearEndInventoryValuation(db, ctx) {
  const valuation = historicalInventoryValuation(db, ctx.year_end);
  const rows = valuation.map((row) => ({
    ...row,
    average_book_cost: row.quantity > 0 ? Math.round(row.book_value / row.quantity) : 0,
  }));
  const bookValue = sum(rows, 'book_value');
  const ledger104 = getRawBalance(db, CODE.INVENTORY, ctx.year_end);
  const difference = bookValue - ledger104;

  const opening = sum(historicalInventoryValuation(db, dayBefore(ctx.year_start)), 'book_value');
  const movement = movementTotals(db, ctx.year_start, ctx.year_end);
  const closingFromMovement = opening + movement.purchase_in - movement.consumption
    - movement.wastage - movement.adjustment;
  const negativeItems = rows.filter((r) => r.quantity < 0 || r.book_value < 0);
  const warnings = [
    'القيم المعروضة هي قيمة دفترية تاريخية مبنية على حركات المخزون المسجلة، وليست جرداً فعلياً ولا تثبت وجود المخزون أو حالته أو اكتماله.',
    'المطابقة مع حساب المخزون (104) تثبت الاتساق الدفتري فقط بين السجل الفرعي والأستاذ، ولا تثبت دقة المخزون الفعلي.',
    'لا يوجد جرد فعلي مسجل في النظام؛ حالة التحقق المادي: غير متوفر — لا يوجد جرد فعلي مسجل. المخزون قبل تاريخ بداية المحاسبة يُفترض صفراً ولا يوجد قيد تسوية جرد.',
  ];
  if (difference !== 0) warnings.push('تحذير: قيمة المخزون الدفترية التاريخية لا تطابق رصيد حساب المخزون (104).');
  if (negativeItems.length) warnings.push('تحذير: توجد أصناف برصيد كمي أو قيمة دفترية سالبة؛ راجع الحركات المسجلة.');
  if (Math.abs(closingFromMovement - bookValue) !== 0) {
    warnings.push('تحذير: حركة قيمة المخزون الدفترية خلال السنة لا تطابق الرصيد الختامي المحسوب من الحركات.');
  }

  return buildAnnualReport(ctx, 'year_end_inventory_valuation', 'تقييم المخزون الدفتري في نهاية السنة', {
    sections: [
      section(
        'book_inventory_valuation',
        'تقييم المخزون الدفتري التاريخي',
        [
          { key: 'name', label: 'الصنف', kind: 'text' },
          { key: 'quantity', label: 'الكمية الدفترية', kind: 'number' },
          { key: 'average_book_cost', label: 'متوسط التكلفة الدفترية', kind: 'money' },
          { key: 'book_value', label: 'القيمة الدفترية التاريخية', kind: 'money' },
        ],
        rows,
        {
          totals: { quantity: sum(rows, 'quantity'), book_value: bookValue },
          notes_ar: 'قيمة دفترية تاريخية — ليست جرداً فعلياً. تُحتسب من حركات المشتريات والاستهلاك والهالك حتى نهاية السنة.',
        },
      ),
      section(
        'book_inventory_movement',
        'حركة قيمة المخزون الدفتري خلال السنة',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'قيمة المخزون الدفتري أول الفترة', amount: opening },
          { description: 'المشتريات الداخلة إلى المخزون', amount: movement.purchase_in },
          { description: 'استهلاك المخزون (تكلفة البضاعة المباعة)', amount: -movement.consumption },
          { description: 'الهالك والفاقد من المخزون', amount: -movement.wastage },
          { description: 'تسويات المخزون', amount: -movement.adjustment },
          { description: 'قيمة المخزون الدفتري آخر الفترة (من الحركات)', amount: closingFromMovement },
        ],
        {
          totals: {
            opening_value: opening,
            purchases_in: movement.purchase_in,
            consumption: movement.consumption,
            wastage: movement.wastage,
            adjustment: movement.adjustment,
            closing_value: closingFromMovement,
          },
        },
      ),
      section(
        'ledger_reconciliation_104',
        'مطابقة السجل الفرعي للمخزون مع حساب 104 (مطابقة دفترية فقط)',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'قيمة المخزون الدفترية التاريخية (السجل الفرعي)', amount: bookValue },
          { description: 'رصيد حساب المخزون (104) في الأستاذ', amount: ledger104 },
          { description: 'الفرق', amount: difference },
        ],
        {
          totals: { book_value: bookValue, ledger_104: ledger104, difference },
          notes_ar: 'المطابقة دفترية فقط ولا تثبت وجود المخزون الفعلي أو سلامته أو اكتمال حركاته أو قيمته القابلة للتحقق.',
        },
      ),
      section(
        'physical_verification_status',
        'حالة التحقق المادي',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'status', label: 'الحالة', kind: 'text' },
        ],
        [
          { description: 'حالة الجرد الفعلي للمخزون', status: PHYSICAL_STATUS_AR },
          { description: 'التحقق المادي من الكميات والقيمة', status: 'غير متوفر — لا يوجد جرد فعلي مسجل' },
        ],
        {
          notes_ar: 'لا يوجد في النظام جرد فعلي للمخزون؛ لا يمكن اعتبار القيمة الدفترية دليلاً على الكميات الموجودة فعلاً.',
        },
      ),
    ],
    kpis: [
      kpi('book_value', 'قيمة المخزون الدفترية التاريخية', bookValue),
      kpi('ledger_104', 'رصيد حساب المخزون (104)', ledger104),
      kpi('difference', 'فرق المطابقة الدفترية', difference),
      kpi('physical_status', 'حالة التحقق المادي', PHYSICAL_STATUS_AR, 'text'),
    ],
    totals: {
      book_value: bookValue,
      ledger_104: ledger104,
      difference,
      items_count: rows.length,
      quantity: sum(rows, 'quantity'),
      opening_value: opening,
      purchases_in: movement.purchase_in,
      consumption: movement.consumption,
      wastage: movement.wastage,
      adjustment: movement.adjustment,
      closing_value: closingFromMovement,
      physical_verified: false,
    },
    notes_ar: 'تقييم المخزون الدفتري التاريخي — قيمة دفترية مبنية على الحركات، وليست جرداً فعلياً ولا تثبت دقة المخزون المادي. المطابقة مع حساب 104 دفترية فقط.',
    warnings,
  });
}
