import { calculateAnnualCashFlow } from './cash-flow.js';
import { calculateFinancialPosition } from './financial-position.js';
import { historicalInventoryValuation } from './inventory.js';
import { calculateProfitAndLoss } from './profit-and-loss.js';
import { generateAnnualReceivables } from './receivables.js';
import { generateAnnualPayables } from './payables.js';
import { generateYearEndChecklist } from './checklist.js';
import { calculateAnnualRatios } from './ratios.js';
import { buildAnnualReport, kpi, section, sum } from './context.js';

/** Landing page summary for the annual reporting package. */
export function generateAnnualSummary(db, ctx) {
  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const fp = calculateFinancialPosition(db, ctx.year_end);
  const cf = calculateAnnualCashFlow(db, ctx);
  const inventoryValue = sum(historicalInventoryValuation(db, ctx.year_end), 'book_value');
  const ar = generateAnnualReceivables(db, ctx);
  const ap = generateAnnualPayables(db, ctx);
  const checklist = generateYearEndChecklist(db, ctx);
  const { ratios, auxiliary_proxy: proxy } = calculateAnnualRatios(db, ctx);

  const salesRecords = Number(db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
    FROM sales WHERE is_voided = 0 AND sale_date >= ? AND sale_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const purchasesTotal = Number(db.prepare(`SELECT COALESCE(SUM(total_amount), 0) AS total
    FROM purchases WHERE is_voided = 0 AND purchase_date >= ? AND purchase_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const wastageJournaled = Number(db.prepare(`SELECT COALESCE(SUM(total_cost), 0) AS total
    FROM wastage_entries WHERE is_voided = 0 AND waste_date >= ? AND waste_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const ledger104 = Number(db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) AS total
    FROM journal_entry_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND jl.account_code = '104' AND je.entry_date <= ?`)
    .get(ctx.year_end).total);
  const availableRatios = ratios.filter((r) => r.available).length;
  const unavailableRatios = ratios.length - availableRatios;

  const warnings = [];
  if (!pnl.cogs_recorded) {
    warnings.push('تنبيه: لا توجد قيود على تكلفة البضاعة المباعة (501) خلال السنة؛ مجمل الربح والهوامش ونسبة السحوبات ومعدل دوران المخزون محدودة الدقة أو غير متاحة.');
  } else {
    warnings.push('تنبيه: 501 يعتمد على قيود استهلاك يدوية غير مرتبطة بالإنتاج أو الكميات المبيعة؛ دقة مجمل الربح محدودة.');
  }
  if (inventoryValue !== ledger104) {
    warnings.push('تحذير: قيمة المخزون الدفترية التاريخية لا تطابق رصيد حساب المخزون (104).');
  }
  if (cf.ledgerDifference !== 0) warnings.push('تحذير: مطابقة النقدية الدفترية غير متطابقة.');
  if (!cf.countedSession) warnings.push('لا يوجد جرد نقدي فعلي مسجل حتى نهاية السنة؛ النقد الختامي قيمة دفترية غير مؤكدة بجرد فعلي.');
  if (checklist.totals.warning_count > 0) {
    warnings.push(`قائمة تحقق إقفال السنة تحتوي على ${checklist.totals.warning_count} تنبيه/تنبيهات لا تمنع الإقفال.`);
  }
  if (unavailableRatios > 0) {
    warnings.push(`بعض المؤشرات المالية غير متاحة (${unavailableRatios} من ${ratios.length}) لعدم كفاية البيانات؛ لا تُعرض أرقام تقريبية بدلاً منها.`);
  }

  const ratiosSummaryRows = ratios.map((r) => ({
    name: r.name_ar,
    result: r.available ? r.result_text : `غير متاح — ${r.unavailable_reason_ar}`,
    status: r.status_ar,
  }));

  const sections = [
    section(
      'summary_results',
      'ملخص النتائج المالية',
      [
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
      ],
      [
        { description: 'إيرادات المبيعات (401)', amount: pnl.sales_revenue },
        { description: 'تكلفة البضاعة المباعة (501)', amount: pnl.cogs },
        { description: 'مجمل الربح = 401 − 501', amount: pnl.gross_profit },
        { description: 'دعم غير قابل للرد وإيرادات أخرى (402)', amount: pnl.other_income },
        { description: 'المصروفات التشغيلية (502–514 عدا 501)', amount: pnl.operating_expenses },
        { description: 'صافي الربح / (الخسارة)', amount: pnl.net_result },
      ],
    ),
    section(
      'summary_position',
      'ملخص المركز المالي',
      [
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
      ],
      [
        { description: 'إجمالي الأصول', amount: fp.total_assets },
        { description: 'إجمالي الخصوم', amount: fp.total_liabilities },
        { description: 'إجمالي حقوق الملكية', amount: fp.total_equity },
        { description: 'أرباح سنوات سابقة (303)', amount: fp.retained_earnings },
        { description: 'النقدية (101)', amount: fp.cash },
      ],
      { notes_ar: fp.equation_balanced ? 'معادلة المركز المالي متوازنة.' : 'تحذير: معادلة المركز المالي غير متوازنة.' },
    ),
    section(
      'summary_operations',
      'ملخص النقدية والمخزون والذمم والتشغيل',
      [
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
      ],
      [
        { description: 'صافي التدفقات النقدية الفعلية', amount: cf.netActualCashFlow },
        { description: 'صافي تسويات مطابقة النقدية (ليست تدفقات فعلية)', amount: cf.netReconciliationAdjustments },
        { description: 'رصيد النقدية الدفتري الختامي', amount: cf.closingLedgerCash },
        { description: 'قيمة المخزون الدفتري التاريخية في نهاية السنة', amount: inventoryValue },
        { description: 'رصيد حساب المخزون (104)', amount: ledger104 },
        { description: 'رصيد ضبط الذمم المدينة (103 + 1031)', amount: ar.totals.control_closing },
        { description: 'إجمالي الالتزامات القائمة في نهاية السنة', amount: ap.totals.outstanding },
        { description: 'سجلات المبيعات', amount: salesRecords },
        { description: 'المشتريات', amount: purchasesTotal },
        { description: 'الهالك المُقيّد (514)', amount: wastageJournaled },
      ],
    ),
    section(
      'annual_ratios_summary',
      'المؤشرات المالية السنوية',
      [
        { key: 'name', label: 'المؤشر', kind: 'text' },
        { key: 'result', label: 'النتيجة', kind: 'text' },
        { key: 'status', label: 'الحالة', kind: 'text' },
      ],
      ratiosSummaryRows,
      {
        notes_ar: 'نفس نتائج تقرير المؤشرات المالية السنوية؛ التفاصيل والصيغ والتحذيرات في التقرير المخصص.',
      },
    ),
    section(
      'summary_closing',
      'حالة الإقفال وقائمة التحقق',
      [
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'value', label: 'الحالة / القيمة', kind: 'text' },
      ],
      [
        { description: 'حالة السنة المالية', value: ctx.is_closed ? 'مغلقة' : 'مفتوحة' },
        { description: 'نوع الفترة', value: ctx.is_partial ? 'فترة جزئية' : 'سنة كاملة' },
        { description: 'أهلية الإقفال وفق المراجعة الحالية', value: checklist.totals.can_close ? 'نعم' : 'لا' },
        { description: 'تنبيهات قائمة التحقق (لا تمنع الإقفال)', value: String(checklist.totals.warning_count) },
        { description: 'موانع نظامية قائمة', value: String(checklist.totals.blocker_count) },
        { description: 'قيد إقفال السنة', value: checklist.totals.closing_journal_required ? 'مطلوب' : 'غير مطلوب' },
      ],
    ),
  ];

  return buildAnnualReport(ctx, 'annual_summary', 'ملخص السنة المالية', {
    sections,
    ratios,
    auxiliary_proxy: proxy,
    kpis: [
      kpi('sales_revenue', 'إيرادات المبيعات (401)', pnl.sales_revenue),
      kpi('gross_profit', 'مجمل الربح', pnl.gross_profit),
      kpi('net_result', 'صافي الربح / (الخسارة)', pnl.net_result),
      kpi('assets', 'إجمالي الأصول', fp.total_assets),
      kpi('liabilities', 'إجمالي الخصوم', fp.total_liabilities),
      kpi('equity', 'إجمالي حقوق الملكية', fp.total_equity),
      kpi('cash', 'النقدية (101)', cf.closingLedgerCash),
      kpi('net_actual_cash_flow', 'صافي التدفقات النقدية الفعلية', cf.netActualCashFlow),
      kpi('book_inventory_value', 'قيمة المخزون الدفترية التاريخية', inventoryValue),
      kpi('ar_control_closing', 'رصيد ضبط الذمم المدينة', ar.totals.control_closing),
      kpi('ap_outstanding', 'الالتزامات القائمة', ap.totals.outstanding),
      kpi('ratios_available', 'المؤشرات المتاحة', `${availableRatios} من ${ratios.length}`, 'text'),
    ],
    totals: {
      sales_revenue: pnl.sales_revenue,
      cogs: pnl.cogs,
      gross_profit: pnl.gross_profit,
      other_income: pnl.other_income,
      operating_expenses: pnl.operating_expenses,
      net_result: pnl.net_result,
      assets: fp.total_assets,
      liabilities: fp.total_liabilities,
      equity: fp.total_equity,
      cash: cf.closingLedgerCash,
      net_actual_cash_flow: cf.netActualCashFlow,
      net_reconciliation_adjustments: cf.netReconciliationAdjustments,
      closing_ledger_cash: cf.closingLedgerCash,
      book_inventory_value: inventoryValue,
      ledger_104: ledger104,
      ar_control_closing: ar.totals.control_closing,
      ap_outstanding: ap.totals.outstanding,
      sales_records: salesRecords,
      purchases_total: purchasesTotal,
      wastage_journaled: wastageJournaled,
      can_close: checklist.totals.can_close,
      checklist_warning_count: checklist.totals.warning_count,
      checklist_blocker_count: checklist.totals.blocker_count,
      ratios_total: ratios.length,
      ratios_available: availableRatios,
      ratios_unavailable: unavailableRatios,
      equation_balanced: fp.equation_balanced,
    },
    notes_ar: 'ملخص السنة المالية: الصفحة الرئيسية لحزمة التقارير السنوية. تعرض النتائج والمركز المالي ومؤشرات النقدية والمخزون والذمم وحالة الإقفال وقائمة التحقق والمؤشرات المالية السنوية. جميع الأرقام من القيود والسجلات المحلية.',
    warnings,
    extra: {
      checklist_summary: {
        can_close: checklist.totals.can_close,
        already_closed: checklist.totals.already_closed,
        warning_count: checklist.totals.warning_count,
        blocker_count: checklist.totals.blocker_count,
        closing_journal_required: checklist.totals.closing_journal_required,
      },
    },
  });
}
