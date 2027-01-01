import {
  getPeriodTrialBalance, getRawBalance, getTrialBalance, verifyAllJournalsBalanced,
} from '../../accounting/journal.js';
import { CODE } from '../../db/accounts.js';
import { getUnclosedCashDays } from '../cash.js';
import { calculateAnnualCashFlow } from './cash-flow.js';
import { calculateFinancialPosition } from './financial-position.js';
import { historicalInventoryValuation } from './inventory.js';
import { calculateProfitAndLoss } from './profit-and-loss.js';
import { generateAnnualReceivables } from './receivables.js';
import { generateAnnualPayables } from './payables.js';
import { buildAnnualReport, kpi, section, sum } from './context.js';

const STATUS_AR = Object.freeze({
  ok: 'سليم',
  warning: 'تحذير',
});

function check(area, title, status, details) {
  return { area, check: title, status, status_ar: STATUS_AR[status], details };
}

/** Runs all read-only anomaly checks for the selected fiscal year. */
export function runAnnualAnomalyChecks(db, ctx) {
  const checks = [];

  // 1. Journal integrity.
  const journalCheck = verifyAllJournalsBalanced(db);
  checks.push(check(
    'سلامة القيود',
    'توازن جميع القيود المحاسبية النشطة',
    journalCheck.valid ? 'ok' : 'warning',
    journalCheck.valid
      ? `تم فحص ${journalCheck.checked} قيداً نشطاً وجميعها متوازنة.`
      : `يوجد ${journalCheck.errors.length} قيداً غير متوازن أو بلا مبلغ.`,
  ));

  // 2. Trial balance balance at year-end.
  const tb = getTrialBalance(db, ctx.year_end);
  const totalDebit = tb.reduce((s, a) => s + a.total_debit, 0);
  const totalCredit = tb.reduce((s, a) => s + a.total_credit, 0);
  checks.push(check(
    'سلامة القيود',
    'توازن ميزان المراجعة في نهاية السنة',
    totalDebit === totalCredit ? 'ok' : 'warning',
    totalDebit === totalCredit
      ? `إجمالي المدين يساوي إجمالي الدائن (${totalDebit}).`
      : `إجمالي المدين ${totalDebit} لا يساوي إجمالي الدائن ${totalCredit}.`,
  ));

  // 3. Financial position equation.
  const fp = calculateFinancialPosition(db, ctx.year_end);
  checks.push(check(
    'سلامة القيود',
    'معادلة المركز المالي (الأصول = الخصوم + حقوق الملكية)',
    fp.equation_balanced ? 'ok' : 'warning',
    fp.equation_balanced
      ? 'معادلة المركز المالي متوازنة.'
      : `الأصول ${fp.total_assets} لا تساوي الخصوم ${fp.total_liabilities} + حقوق الملكية ${fp.total_equity}.`,
  ));

  // 4. Inventory subledger vs ledger 104.
  const valuation = historicalInventoryValuation(db, ctx.year_end);
  const bookValue = sum(valuation, 'book_value');
  const ledger104 = getRawBalance(db, CODE.INVENTORY, ctx.year_end);
  const inventoryDiff = bookValue - ledger104;
  checks.push(check(
    'المخزون',
    'مطابقة السجل الفرعي للمخزون مع حساب 104 (دفترية فقط)',
    inventoryDiff === 0 ? 'ok' : 'warning',
    inventoryDiff === 0
      ? 'قيمة المخزون الدفترية التاريخية تطابق رصيد 104؛ المطابقة دفترية ولا تثبت الجرد الفعلي.'
      : `قيمة المخزون الدفترية ${bookValue} لا تطابق رصيد 104 (${ledger104})؛ الفرق ${inventoryDiff}.`,
  ));
  const negativeItems = valuation.filter((r) => r.quantity < 0 || r.book_value < 0);
  checks.push(check(
    'المخزون',
    'عدم وجود أرصدة مخزون سالبة',
    negativeItems.length === 0 ? 'ok' : 'warning',
    negativeItems.length === 0
      ? 'لا توجد أصناف بكمية أو قيمة دفترية سالبة.'
      : `توجد أصناف سالبة: ${negativeItems.map((i) => i.name).join('، ')}.`,
  ));

  // 5. Sales records vs ledger 401.
  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const salesTableRow = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
    FROM sales WHERE is_voided = 0 AND sale_date >= ? AND sale_date <= ?`).get(ctx.year_start, ctx.year_end);
  const salesRecords = Number(salesTableRow.total);
  checks.push(check(
    'المبيعات',
    'مطابقة سجلات المبيعات مع إيرادات المبيعات (401)',
    salesRecords === pnl.sales_revenue ? 'ok' : 'warning',
    salesRecords === pnl.sales_revenue
      ? 'إجمالي سجلات المبيعات يطابق الحساب 401.'
      : `سجلات المبيعات ${salesRecords} لا تطابق الحساب 401 (${pnl.sales_revenue})؛ الفرق ${salesRecords - pnl.sales_revenue}.`,
  ));

  // 6. Purchases vs purchase journals and inventory movements.
  const purchaseTable = Number(db.prepare(`SELECT COALESCE(SUM(total_amount), 0) AS total
    FROM purchases WHERE is_voided = 0 AND purchase_date >= ? AND purchase_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const purchaseLedger = Number(db.prepare(`SELECT COALESCE(SUM(jl.debit), 0) AS total
    FROM journal_entry_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND je.reference_type = 'purchase'
      AND je.entry_date >= ? AND je.entry_date <= ? AND jl.account_code = '104'`)
    .get(ctx.year_start, ctx.year_end).total);
  const purchaseMovements = Number(db.prepare(`SELECT COALESCE(SUM(total_cost), 0) AS total
    FROM inventory_movements WHERE movement_type = 'purchase_in'
      AND movement_date >= ? AND movement_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const purchaseOk = purchaseTable === purchaseLedger && purchaseTable === purchaseMovements;
  checks.push(check(
    'المشتريات',
    'مطابقة سجلات المشتريات مع قيود المشتريات وحركات المخزون',
    purchaseOk ? 'ok' : 'warning',
    purchaseOk
      ? 'سجلات المشتريات تطابق قيود حساب 104 وحركات الدخول إلى المخزون.'
      : `المشتريات ${purchaseTable}، قيود المشتريات ${purchaseLedger}، حركات المخزون ${purchaseMovements}.`,
  ));

  // 7. Wastage records vs ledger 514 and movements.
  const wastageTable = Number(db.prepare(`SELECT COALESCE(SUM(total_cost), 0) AS total
    FROM wastage_entries WHERE is_voided = 0 AND waste_date >= ? AND waste_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const wastageLedger = Number(getPeriodTrialBalance(db, ctx.year_start, ctx.year_end, { excludeYearEndClose: true })
    .find((a) => a.code === CODE.WASTAGE)?.balance ?? 0);
  const wastageMovements = Number(db.prepare(`SELECT COALESCE(SUM(im.total_cost), 0) AS total
    FROM inventory_movements im JOIN wastage_entries we ON we.id = im.wastage_entry_id
    WHERE we.is_voided = 0 AND im.movement_type = 'wastage'
      AND im.movement_date >= ? AND im.movement_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const wastageOk = wastageTable === wastageLedger && wastageTable === wastageMovements;
  checks.push(check(
    'الهالك والفاقد',
    'مطابقة الهالك المُقيّد مع حساب 514 وحركات المخزون',
    wastageOk ? 'ok' : 'warning',
    wastageOk
      ? 'الهالك المُقيّد يطابق حساب 514 وحركات المخزون.'
      : `الهالك ${wastageTable}، حساب 514 ${wastageLedger}، حركات المخزون ${wastageMovements}.`,
  ));

  // 8. Receivables control vs composed records.
  const ar = generateAnnualReceivables(db, ctx);
  checks.push(check(
    'الذمم المدينة',
    'مطابقة رصيد الضبط الدفتري (103 + 1031) مع سجلات المبيعات الآجلة والسلف القائمة',
    ar.totals.difference === 0 ? 'ok' : 'warning',
    ar.totals.difference === 0
      ? 'رصيد الضبط يطابق مجموع السجلات المركّبة؛ لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات ولا يمكن تأكيد الذمم حسب العميل.'
      : `فرق المطابقة ${ar.totals.difference}؛ لا يثبت وجود ذمة مستحقة لعميل معين.`,
  ));

  // 9. Payables subledger vs ledger liabilities.
  const ap = generateAnnualPayables(db, ctx);
  checks.push(check(
    'الذمم الدائنة',
    'مطابقة الالتزامات القائمة مع أرصدة حسابات الخصوم الدفترية',
    ap.totals.ledger_difference === 0 ? 'ok' : 'warning',
    ap.totals.ledger_difference === 0
      ? 'الالتزامات القائمة تطابق أرصدة حسابات الخصوم الدفترية.'
      : `التزامات السجل الفرعي ${ap.totals.outstanding}، أرصدة الخصوم الدفترية ${ap.totals.ledger_liabilities}، الفرق ${ap.totals.ledger_difference}.`,
  ));

  // 10. Expenses ledger vs source records.
  const expensesTable = Number(db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
    FROM expenses WHERE is_voided = 0 AND expense_date >= ? AND expense_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const cashShortage = Number(db.prepare(`SELECT COALESCE(SUM(CASE WHEN difference > 0 THEN difference ELSE 0 END), 0) AS total
    FROM cash_sessions WHERE session_date >= ? AND session_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const expectedExpenseLedger = expensesTable + wastageTable + cashShortage;
  checks.push(check(
    'المصروفات',
    'مطابقة المصروفات الدفترية (502–514 عدا 501) مع المصادر',
    expectedExpenseLedger === pnl.operating_expenses ? 'ok' : 'warning',
    expectedExpenseLedger === pnl.operating_expenses
      ? 'المصروفات الدفترية تطابق سجلات المصروفات والهالك وفروق التسوية النقدية.'
      : `المصروفات الدفترية ${pnl.operating_expenses}، مجموع المصادر ${expectedExpenseLedger} (مصروفات ${expensesTable} + هالك ${wastageTable} + عجز نقدي ${cashShortage})؛ الفرق ${pnl.operating_expenses - expectedExpenseLedger}.`,
  ));

  // 11. Cash ledger movement and physical count bridge.
  const cf = calculateAnnualCashFlow(db, ctx);
  checks.push(check(
    'النقدية',
    'مطابقة حركة النقدية الدفترية (افتتاحي + تدفقات فعلية + تسويات = ختامي)',
    cf.ledgerDifference === 0 && !cf.sessionAdjustmentDiscrepancy ? 'ok' : 'warning',
    cf.ledgerDifference === 0 && !cf.sessionAdjustmentDiscrepancy
      ? 'مطابقة النقدية الدفترية سليمة وتسويات جلسات الإقفال مطابقة للقيود.'
      : `فرق الرصيد الدفتري ${cf.ledgerDifference}؛ تعارض تسويات الجلسات: ${cf.sessionAdjustmentDiscrepancy ? 'نعم' : 'لا'}.`,
  ));
  checks.push(check(
    'النقدية',
    'مطابقة آخر جرد نقدي فعلي مع الرصيد الدفتري الختامي',
    cf.countedSession && cf.bridgeResidual === 0 ? 'ok' : 'warning',
    !cf.countedSession
      ? 'لا يوجد جرد نقدي فعلي مسجل حتى نهاية السنة.'
      : cf.bridgeResidual === 0
        ? `آخر جرد فعلي بتاريخ ${cf.countDate}؛ الفرق المتبقي صفر (المطابقة تفسر الحركات الدفترية فقط).`
        : `آخر جرد فعلي بتاريخ ${cf.countDate}؛ الفرق المتبقي ${cf.bridgeResidual}.`,
  ));
  if (cf.countedSession && cf.countDate < ctx.year_end) {
    checks.push(check(
      'النقدية',
      'التحقق المادي من النقدية في تاريخ نهاية السنة',
      'warning',
      `آخر جرد نقدي فعلي بتاريخ ${cf.countDate} يسبق نهاية السنة؛ رصيد نهاية السنة غير موثق بجرد فعلي.`,
    ));
  }
  if (cf.latestDerived) {
    checks.push(check(
      'النقدية',
      'الإقفال النقدي التقديري',
      'warning',
      `توجد جلسة إقفال تقديري بتاريخ ${cf.latestDerived.session_date} وهي غير موثقة بالعدّ ولا تُعتبر نقداً فعلياً.`,
    ));
  }

  // 12. Unclosed cash days.
  const unclosedDays = getUnclosedCashDays(db, ctx.year_end);
  checks.push(check(
    'النقدية',
    'الأيام النقدية غير المغلقة حتى نهاية السنة',
    unclosedDays.length === 0 ? 'ok' : 'warning',
    unclosedDays.length === 0
      ? 'لا توجد أيام نقدية غير مغلقة.'
      : `أيام غير مغلقة: ${unclosedDays.map((d) => d.date).join('، ')}.`,
  ));

  // 13. Bank memo.
  if (cf.bankInflow !== 0 || cf.bankOutflow !== 0) {
    checks.push(check(
      'النقدية',
      'حركة حساب البنك (102)',
      'warning',
      `حساب البنك (102) له حركات خلال السنة (داخل ${cf.bankInflow}، خارج ${cf.bankOutflow}) وهو مستبعد من قائمة التدفقات النقدية ويُعرض كمذكرة.`,
    ));
  }

  // 14. Normal balances.
  const abnormal = tb.filter((a) => (a.type === 'asset' && a.balance < 0) || (a.type === 'liability' && a.balance > 0));
  checks.push(check(
    'الأرصدة الطبيعية',
    'عدم وجود أرصدة غير طبيعية في الأصول والخصوم',
    abnormal.length === 0 ? 'ok' : 'warning',
    abnormal.length === 0
      ? 'لا توجد أرصدة غير طبيعية في حسابات الأصول والخصوم.'
      : `حسابات بأرصدة غير طبيعية: ${abnormal.map((a) => `${a.code} ${a.name_ar}`).join('، ')}.`,
  ));

  // 15. Journal-to-source linkage.
  const linkTables = [
    ['sale', 'sales', true],
    ['purchase', 'purchases', true],
    ['expense', 'expenses', true],
    ['funding', 'funding', true],
    ['withdrawal', 'withdrawals', true],
    ['liability', 'liabilities', true],
    ['liability_payment', 'liability_payments', true],
    ['wastage', 'wastage_entries', true],
    ['withdrawal_settlement', 'withdrawal_settlements', false],
    ['cogs_consumption', 'cogs_entries', true],
    ['cash_session', 'cash_sessions', false],
  ];
  let orphanCount = 0;
  const orphanTypes = [];
  for (const [refType, table, hasVoid] of linkTables) {
    const voidClause = hasVoid ? 'AND t.is_voided = 0' : '';
    const row = db.prepare(`SELECT COUNT(*) AS c FROM journal_entries je
      WHERE je.is_voided = 0 AND je.reference_type = ?
        AND NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.id = je.reference_id ${voidClause})`).get(refType);
    if (Number(row.c) > 0) {
      orphanCount += Number(row.c);
      orphanTypes.push(`${refType}: ${row.c}`);
    }
  }
  checks.push(check(
    'الترابط',
    'ترابط القيود النشطة مع العمليات المصدرية',
    orphanCount === 0 ? 'ok' : 'warning',
    orphanCount === 0
      ? 'جميع القيود النشطة مرتبطة بعمليات مصدرية نشطة.'
      : `قيود نشطة بلا عملية مصدرية نشطة: ${orphanTypes.join('، ')}.`,
  ));

  // 16. Closed-year checks.
  const activeClosing = db.prepare(`SELECT id FROM journal_entries
    WHERE reference_type = 'year_end_close' AND reference_id = ? AND is_voided = 0`).get(ctx.year);
  const hasActivity = pnl.total_revenue !== 0 || pnl.total_expenses !== 0;
  if (ctx.is_closed) {
    const closeOk = (!hasActivity && !activeClosing) || (hasActivity && activeClosing);
    checks.push(check(
      'إقفال السنة',
      'قيد إقفال السنة المالية',
      closeOk ? 'ok' : 'warning',
      closeOk
        ? (activeClosing ? 'السنة مغلقة ويوجد قيد إقفال نشط واحد.' : 'السنة مغلقة بدون قيد إقفال لعدم وجود إيرادات أو مصروفات.')
        : (hasActivity ? 'السنة مغلقة مع وجود نشاط بلا قيد إقفال نشط.' : 'توجد سنة مغلقة بلا نشاط مع قيد إقفال نشط.'),
    ));
    const closedRevenueExpense = tb.filter((a) => ['revenue', 'expense'].includes(a.type) && a.balance !== 0);
    checks.push(check(
      'إقفال السنة',
      'تصفير أرصدة الإيرادات والمصروفات بعد الإقفال',
      closedRevenueExpense.length === 0 ? 'ok' : 'warning',
      closedRevenueExpense.length === 0
        ? 'أرصدة الإيرادات والمصروفات التراكمية صفر بعد الإقفال.'
        : `حسابات لم تُصفَّر بعد الإقفال: ${closedRevenueExpense.map((a) => a.code).join('، ')}.`,
    ));
  } else {
    checks.push(check(
      'إقفال السنة',
      'حالة السنة المالية',
      'ok',
      activeClosing ? 'السنة مفتوحة لكن يوجد قيد إقفال نشط لها؛ راجع السنة المالية.' : 'السنة المالية مفتوحة ولم يتم إقفالها بعد.',
    ));
  }
  const earlierOpen = db.prepare(`SELECT year FROM fiscal_years
    WHERE status = 'open' AND year < ? ORDER BY year`).all(ctx.year).map((r) => r.year);
  if (earlierOpen.length) {
    checks.push(check(
      'إقفال السنة',
      'سنوات مالية أقدم غير مغلقة',
      'warning',
      `سنوات مفتوحة أقدم: ${earlierOpen.join('، ')}.`,
    ));
  }

  return checks;
}

export function generateAccountAnomalyReview(db, ctx) {
  const checks = runAnnualAnomalyChecks(db, ctx);
  const warningChecks = checks.filter((c) => c.status === 'warning');
  const rows = checks.map((c) => ({
    area: c.area,
    check: c.check,
    status: c.status,
    status_ar: c.status_ar,
    details: c.details,
  }));
  const warnings = warningChecks.map((c) => `${c.check}: ${c.details}`);

  return buildAnnualReport(ctx, 'account_anomaly_review', 'مراجعة حركة الحسابات والاستثناءات', {
    sections: [
      section(
        'anomaly_checks',
        'نتائج المراجعة',
        [
          { key: 'area', label: 'المجال', kind: 'text' },
          { key: 'check', label: 'الفحص', kind: 'text' },
          { key: 'status_ar', label: 'النتيجة', kind: 'text' },
          { key: 'details', label: 'التفاصيل', kind: 'text' },
        ],
        rows,
        {
          notes_ar: 'هذه المراجعة للقراءة فقط ولا تغيّر أي قيد أو رصيد ولا تضيف موانع إقفال جديدة.',
        },
      ),
    ],
    kpis: [
      kpi('checks_count', 'عدد الفحوص', checks.length, 'number'),
      kpi('warning_count', 'فحوص بتحذير', warningChecks.length, 'number'),
      kpi('status', 'النتيجة العامة', warningChecks.length ? 'توجد ملاحظات' : 'سليم', 'text'),
    ],
    totals: {
      checks_count: checks.length,
      warning_count: warningChecks.length,
      ok_count: checks.length - warningChecks.length,
      has_warnings: warningChecks.length > 0,
    },
    notes_ar: 'مراجعة سلامة القيود والتسويات والترابط والأرصدة الطبيعية والنقدية وإقفال السنة. التحذيرات لا تمنع الإقفال ولا تضيف موانع إقفال جديدة.',
    warnings,
  });
}
