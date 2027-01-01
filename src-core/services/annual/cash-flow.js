import { getCashBalance } from '../../accounting/journal.js';
import { buildAnnualReport, dayBefore, kpi, section, sum } from './context.js';

const CATEGORIES = [
  { key: 'operating_sales', section: 'operating', direction: 'in', label: 'مبيعات نقدية (401)' },
  { key: 'operating_support', section: 'operating', direction: 'in', label: 'دعم غير قابل للرد وإيرادات أخرى (402)' },
  { key: 'operating_other_in', section: 'operating', direction: 'in', label: 'مقبوضات تشغيلية نقدية أخرى' },
  { key: 'operating_purchases', section: 'operating', direction: 'out', label: 'مشتريات نقدية من المخزون' },
  { key: 'operating_expenses', section: 'operating', direction: 'out', label: 'مصروفات تشغيلية نقدية' },
  { key: 'operating_liabilities', section: 'operating', direction: 'out', label: 'سداد التزامات تشغيلية (201/2011/2012/204)' },
  { key: 'operating_other_out', section: 'operating', direction: 'out', label: 'مدفوعات تشغيلية نقدية أخرى' },

  { key: 'investing_settlements', section: 'investing', direction: 'in', label: 'استرداد سلف قابلة للاسترداد' },
  { key: 'investing_disposals', section: 'investing', direction: 'in', label: 'متحصلات بيع أصول (105/106)' },
  { key: 'investing_advances', section: 'investing', direction: 'out', label: 'سلف قابلة للاسترداد (103/1031)' },
  { key: 'investing_assets', section: 'investing', direction: 'out', label: 'شراء أصول (105/106)' },

  { key: 'financing_capital', section: 'financing', direction: 'in', label: 'مساهمات رأس مال المالك (301)' },
  { key: 'financing_loans_in', section: 'financing', direction: 'in', label: 'قروض وتمويل قابل للرد مستلم (202)' },
  { key: 'financing_loans_out', section: 'financing', direction: 'out', label: 'سداد قروض وتمويل قابل للرد (202)' },
  { key: 'financing_withdrawals', section: 'financing', direction: 'out', label: 'سحوبات نهائية للمالك والعائلة وغيرها (302/3021/3022)' },

  { key: 'unclassified_in', section: 'unclassified', direction: 'in', label: 'تدفقات نقدية فعلية أخرى غير مصنفة (وارد)' },
  { key: 'unclassified_out', section: 'unclassified', direction: 'out', label: 'تدفقات نقدية فعلية أخرى غير مصنفة (صادر)' },
];

const CATEGORY_BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

const OPERATING_COUNTERPART = new Set([
  '201', '2011', '2012', '203', '204', '401', '402',
  '501', '502', '503', '504', '505', '506', '507', '508', '509', '510', '511', '512', '513', '5131', '514',
]);

function resolveCategory(key, direction) {
  const category = CATEGORY_BY_KEY.get(key);
  if (category && category.direction === direction) return category;
  return direction === 'in' ? CATEGORY_BY_KEY.get('unclassified_in') : CATEGORY_BY_KEY.get('unclassified_out');
}

function classifyLine(db, line, counterpartCodes) {
  const direction = Number(line.debit) > 0 ? 'in' : 'out';
  const ref = line.reference_type;
  const refId = line.reference_id;

  switch (ref) {
    case 'sale':
      return resolveCategory(direction === 'in' ? 'operating_sales' : 'unclassified_in', direction);
    case 'purchase':
      return resolveCategory(direction === 'out' ? 'operating_purchases' : 'unclassified_in', direction);
    case 'expense':
      return resolveCategory(direction === 'out' ? 'operating_expenses' : 'unclassified_in', direction);
    case 'funding': {
      const row = db.prepare('SELECT funding_type FROM funding WHERE id = ?').get(refId);
      if (!row) break;
      if (row.funding_type === 'owner_capital') return resolveCategory('financing_capital', direction);
      if (['family_loan', 'other_loan'].includes(row.funding_type)) return resolveCategory('financing_loans_in', direction);
      if (['family_support', 'other_support'].includes(row.funding_type)) return resolveCategory('operating_support', direction);
      break;
    }
    case 'withdrawal': {
      const row = db.prepare('SELECT recoverable FROM withdrawals WHERE id = ?').get(refId);
      if (!row) break;
      return row.recoverable
        ? resolveCategory('investing_advances', direction)
        : resolveCategory('financing_withdrawals', direction);
    }
    case 'withdrawal_settlement':
      return resolveCategory('investing_settlements', direction);
    case 'liability_payment': {
      const row = db.prepare(`SELECT lp.id, l.account_code, l.debt_type
        FROM liability_payments lp JOIN liabilities l ON l.id = lp.liability_id
        WHERE lp.id = ?`).get(refId);
      if (!row) break;
      const isFinancing = row.account_code === '202' || ['loan', 'repayable_funding'].includes(row.debt_type);
      return resolveCategory(isFinancing ? 'financing_loans_out' : 'operating_liabilities', direction);
    }
    case 'liability': {
      const row = db.prepare('SELECT account_code, debt_type FROM liabilities WHERE id = ?').get(refId);
      if (!row) break;
      const isFinancing = row.account_code === '202' || ['loan', 'repayable_funding'].includes(row.debt_type);
      if (direction === 'in') {
        return resolveCategory(isFinancing ? 'financing_loans_in' : 'operating_other_in', direction);
      }
      return resolveCategory('operating_other_out', direction);
    }
    default:
      break;
  }

  // Fallback by counterpart account so an unexpected reference type is still
  // classified sensibly; truly unknown movements stay in the unclassified line.
  const codes = counterpartCodes.get(line.entry_id) ?? new Set();
  if (codes.has('105') || codes.has('106')) {
    return resolveCategory(direction === 'in' ? 'investing_disposals' : 'investing_assets', direction);
  }
  if (codes.has('103') || codes.has('1031')) {
    return resolveCategory(direction === 'in' ? 'investing_settlements' : 'investing_advances', direction);
  }
  if (codes.has('301')) return resolveCategory('financing_capital', direction);
  if (codes.has('202')) {
    return resolveCategory(direction === 'in' ? 'financing_loans_in' : 'financing_loans_out', direction);
  }
  if (codes.has('302') || codes.has('3021') || codes.has('3022')) {
    return resolveCategory('financing_withdrawals', direction);
  }
  if (codes.has('401')) return resolveCategory('operating_sales', direction);
  if (codes.has('402')) return resolveCategory('operating_support', direction);
  for (const code of codes) {
    if (OPERATING_COUNTERPART.has(code)) {
      if (direction === 'in') return resolveCategory('operating_other_in', direction);
      return resolveCategory('operating_other_out', direction);
    }
  }
  return resolveCategory(direction === 'in' ? 'unclassified_in' : 'unclassified_out', direction);
}

function buildFlowSection(sectionKey, title, rows, totals, notes = '') {
  return section(
    sectionKey,
    title,
    [
      { key: 'description', label: 'البند', kind: 'text' },
      { key: 'inflow', label: 'تدفقات داخلة', kind: 'money' },
      { key: 'outflow', label: 'تدفقات خارجة', kind: 'money' },
      { key: 'net', label: 'الصافي', kind: 'money' },
    ],
    rows,
    { totals, notes_ar: notes },
  );
}

function buildFlowRows(sectionName, amountsByKey) {
  return CATEGORIES.filter((c) => c.section === sectionName).map((cat) => {
    const amount = Number(amountsByKey.get(cat.key) ?? 0);
    return {
      key: cat.key,
      description: cat.label,
      inflow: cat.direction === 'in' ? amount : 0,
      outflow: cat.direction === 'out' ? amount : 0,
      net: cat.direction === 'in' ? amount : -amount,
    };
  });
}

function flowTotals(rows) {
  const inflow = sum(rows, 'inflow');
  const outflow = sum(rows, 'outflow');
  return { inflow, outflow, net: inflow - outflow };
}

/** Shared cash-flow calculation used by the cash-flow statement and cash summary. */
export function calculateAnnualCashFlow(db, ctx) {
  const rawLines = db.prepare(`SELECT je.id AS entry_id, je.entry_date, je.reference_type, je.reference_id,
      je.description, jl.debit, jl.credit, jl.memo
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND jl.account_code = '101'
      AND je.entry_date >= ? AND je.entry_date <= ?
    ORDER BY je.entry_date, je.id, jl.id`).all(ctx.year_start, ctx.year_end);

  const counterpartRows = db.prepare(`SELECT DISTINCT jl.entry_id, jl.account_code
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND jl.account_code <> '101'
      AND je.entry_date >= ? AND je.entry_date <= ?`).all(ctx.year_start, ctx.year_end);
  const counterpartCodes = new Map();
  for (const row of counterpartRows) {
    if (!counterpartCodes.has(row.entry_id)) counterpartCodes.set(row.entry_id, new Set());
    counterpartCodes.get(row.entry_id).add(row.account_code);
  }

  const actualLines = rawLines.filter((line) => line.reference_type !== 'cash_session');
  const sessionLines = rawLines.filter((line) => line.reference_type === 'cash_session');

  const amountsByKey = new Map();
  for (const line of actualLines) {
    const category = classifyLine(db, line, counterpartCodes);
    const amount = Number(line.debit) > 0 ? Number(line.debit) : Number(line.credit);
    amountsByKey.set(category.key, (amountsByKey.get(category.key) ?? 0) + amount);
  }

  const operatingRows = buildFlowRows('operating', amountsByKey);
  const investingRows = buildFlowRows('investing', amountsByKey);
  const financingRows = buildFlowRows('financing', amountsByKey);
  const unclassifiedRows = buildFlowRows('unclassified', amountsByKey).filter((r) => r.inflow !== 0 || r.outflow !== 0);
  const operatingTotals = flowTotals(operatingRows);
  const investingTotals = flowTotals(investingRows);
  const financingTotals = flowTotals(financingRows);
  const unclassifiedTotals = flowTotals(unclassifiedRows);
  const netActualCashFlow = operatingTotals.net + investingTotals.net + financingTotals.net + unclassifiedTotals.net;

  // Cash-session differences are reconciliation adjustments, never actual flows.
  let adjustmentIn = 0;
  let adjustmentOut = 0;
  for (const line of sessionLines) {
    if (Number(line.debit) > 0) adjustmentIn += Number(line.debit);
    else adjustmentOut += Number(line.credit);
  }
  const netReconciliationAdjustments = adjustmentIn - adjustmentOut;

  const sessions = db.prepare(`SELECT * FROM cash_sessions
    WHERE session_date >= ? AND session_date <= ? ORDER BY session_date`).all(ctx.year_start, ctx.year_end);
  const sessionShortages = sessions.reduce((s, row) => s + Math.max(Number(row.difference), 0), 0);
  const sessionOverages = sessions.reduce((s, row) => s + Math.max(-Number(row.difference), 0), 0);
  const sessionAdjustmentDiscrepancy = (adjustmentOut !== sessionShortages) || (adjustmentIn !== sessionOverages);

  const openingLedgerCash = getCashBalance(db, dayBefore(ctx.year_start));
  const closingLedgerCash = getCashBalance(db, ctx.year_end);
  const netChangeInLedgerCash = netActualCashFlow + netReconciliationAdjustments;
  const computedClosingLedger = openingLedgerCash + netChangeInLedgerCash;
  const ledgerDifference = closingLedgerCash - computedClosingLedger;

  // Latest physical cash count up to year-end (never a derived closing).
  const countedSession = db.prepare(`SELECT * FROM cash_sessions
    WHERE session_date <= ?
      AND closing_method IN ('actual', 'combined')
      AND (actual_counted_balance IS NOT NULL OR actual_closing_balance IS NOT NULL)
    ORDER BY session_date DESC LIMIT 1`).get(ctx.year_end);
  const countedAmount = countedSession
    ? Number(countedSession.actual_counted_balance ?? countedSession.actual_closing_balance)
    : null;
  const countDate = countedSession?.session_date ?? null;

  let actualAfterCount = 0;
  let adjustmentsAfterCount = 0;
  let computedFromCount = null;
  let bridgeResidual = null;
  if (countedSession) {
    const afterRows = db.prepare(`SELECT reference_type, direction, amount
      FROM cash_movements
      WHERE entry_date > ? AND entry_date <= ?`).all(countDate, ctx.year_end);
    for (const row of afterRows) {
      if (row.reference_type === 'cash_session') {
        adjustmentsAfterCount += row.direction === 'in' ? Number(row.amount) : -Number(row.amount);
      } else {
        actualAfterCount += row.direction === 'in' ? Number(row.amount) : -Number(row.amount);
      }
    }
    computedFromCount = countedAmount + actualAfterCount + adjustmentsAfterCount;
    bridgeResidual = closingLedgerCash - computedFromCount;
  }

  const latestDerived = db.prepare(`SELECT * FROM cash_sessions
    WHERE session_date <= ?
      AND (closing_method = 'derived' OR closing_status = 'derived_unverified')
    ORDER BY session_date DESC LIMIT 1`).get(ctx.year_end);

  const bankRow = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN jl.debit > 0 THEN jl.debit ELSE 0 END), 0) AS inflow,
      COALESCE(SUM(CASE WHEN jl.credit > 0 THEN jl.credit ELSE 0 END), 0) AS outflow
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND jl.account_code = '102'
      AND je.entry_date >= ? AND je.entry_date <= ?`).get(ctx.year_start, ctx.year_end);

  return {
    openingLedgerCash,
    closingLedgerCash,
    netActualCashFlow,
    operatingTotals,
    investingTotals,
    financingTotals,
    unclassifiedTotals,
    operatingRows,
    investingRows,
    financingRows,
    unclassifiedRows,
    adjustmentIn,
    adjustmentOut,
    netReconciliationAdjustments,
    sessionShortages,
    sessionOverages,
    sessionAdjustmentDiscrepancy,
    sessions,
    netChangeInLedgerCash,
    computedClosingLedger,
    ledgerDifference,
    countedSession,
    countedAmount,
    countDate,
    actualAfterCount,
    adjustmentsAfterCount,
    computedFromCount,
    bridgeResidual,
    latestDerived,
    bankInflow: Number(bankRow.inflow),
    bankOutflow: Number(bankRow.outflow),
  };
}

function physicalStatusText(countDate, yearEnd, hasDerived) {
  if (!countDate) {
    return 'لا يوجد جرد نقدي فعلي مسجل حتى نهاية السنة؛ لا يمكن تأكيد النقد الفعلي في نهاية السنة.';
  }
  const base = countDate === yearEnd
    ? `تم عدّ النقد الفعلي بتاريخ نهاية السنة (${countDate}).`
    : `آخر جرد نقدي فعلي بتاريخ ${countDate} قبل نهاية السنة؛ رصيد نهاية السنة غير موثق بجرد فعلي، والمطابقة تفسر الحركات الدفترية فقط.`;
  return hasDerived ? `${base} توجد جلسة إقفال تقديرية لاحقة غير موثقة بالعدّ.` : base;
}

/** Physical-count / derived-balance reconciliation section (shared with cash summary). */
export function buildPhysicalCashSection(cf, ctx) {
  const physicalStatus = physicalStatusText(cf.countDate, ctx.year_end, Boolean(cf.latestDerived));
  const physicalRows = [];
  if (cf.countedSession) {
    physicalRows.push(
      { description: 'آخر جرد نقدي فعلي — المبلغ المعدود', date: cf.countDate, amount: cf.countedAmount },
      { description: 'صافي التدفقات النقدية الفعلية بعد تاريخ الجرد', date: cf.countDate, amount: cf.actualAfterCount },
      { description: 'صافي تسويات مطابقة النقدية بعد تاريخ الجرد', date: cf.countDate, amount: cf.adjustmentsAfterCount },
      { description: 'رصيد النقدية الدفتري الختامي المشتق من الجرد', date: ctx.year_end, amount: cf.computedFromCount },
      { description: 'رصيد النقدية الدفتري الختامي (حساب 101)', date: ctx.year_end, amount: cf.closingLedgerCash },
      { description: 'الفرق المتبقي', date: ctx.year_end, amount: cf.bridgeResidual },
    );
  } else {
    physicalRows.push({
      description: 'لا يوجد جرد نقدي فعلي مسجل — لا يُعرض مبلغ معدود',
      date: ctx.year_end,
      amount: null,
    });
    physicalRows.push({ description: 'رصيد النقدية الدفتري الختامي (حساب 101)', date: ctx.year_end, amount: cf.closingLedgerCash });
  }
  if (cf.latestDerived) {
    physicalRows.push({
      description: 'آخر إقفال تقديري — تقديري غير موثق بالعدّ (وليس نقداً فعلياً)',
      date: cf.latestDerived.session_date,
      amount: Number(cf.latestDerived.derived_balance ?? cf.latestDerived.actual_closing_balance ?? 0),
    });
  }
  return {
    section: section(
      'physical_cash_reconciliation',
      'مطابقة النقدية الدفترية مع آخر جرد فعلي والرصيد التقديري',
      [
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'date', label: 'التاريخ', kind: 'date' },
        { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
      ],
      physicalRows,
      {
        totals: {
          counted_balance: cf.countedAmount,
          actual_flows_after_count: cf.countedSession ? cf.actualAfterCount : null,
          adjustments_after_count: cf.countedSession ? cf.adjustmentsAfterCount : null,
          computed_closing_ledger: cf.computedFromCount,
          closing_ledger_cash: cf.closingLedgerCash,
          bridge_residual: cf.bridgeResidual,
        },
        notes_ar: physicalStatus,
      },
    ),
    physicalStatus,
  };
}

export function generateAnnualCashFlow(db, ctx) {
  const cf = calculateAnnualCashFlow(db, ctx);

  const warnings = [];
  if (cf.unclassifiedTotals.inflow !== 0 || cf.unclassifiedTotals.outflow !== 0) {
    warnings.push('توجد حركات نقدية فعلية لم يتم تصنيفها ضمن التشغيل أو الاستثمار أو التمويل؛ راجع بند التدفقات النقدية الفعلية الأخرى غير المصنفة.');
  }
  if (cf.ledgerDifference !== 0) {
    warnings.push('تحذير: الرصيد الدفتري الختامي المحسوب لا يطابق رصيد حساب النقدية (101) في نهاية السنة.');
  }
  if (cf.sessionAdjustmentDiscrepancy) {
    warnings.push('تحذير: مجموع فروق جلسات الإقفال النقدي لا يطابق قيود تسوية النقدية.');
  }
  if (cf.bridgeResidual !== null && cf.bridgeResidual !== 0) {
    warnings.push('تحذير: مطابقة آخر جرد نقدي فعلي مع الرصيد الدفتري الختامي غير مطابقة (يوجد فرق متبقٍ).');
  }
  if (!cf.countedSession) {
    warnings.push('لا يوجد جرد نقدي فعلي مسجل حتى نهاية السنة؛ النقد الختامي قيمة دفترية غير مؤكدة بجرد فعلي.');
  } else if (cf.countDate < ctx.year_end) {
    warnings.push('آخر جرد نقدي فعلي يسبق نهاية السنة؛ المطابقة تفسر الحركات الدفترية ولا تثبت وجود النقد الفعلي في نهاية السنة.');
  }
  if (cf.latestDerived) {
    warnings.push('توجد جلسات إقفال نقدي تقديرية غير موثقة بالعدّ؛ لا تُعرض كرصيد نقد فعلي معدود.');
  }
  if (cf.bankInflow !== 0 || cf.bankOutflow !== 0) {
    warnings.push('حساب البنك (102) له حركات خلال السنة وهو مستبعد من قائمة التدفقات النقدية؛ يُعرض كمذكرة فقط.');
  }

  const sections = [
    buildFlowSection('operating', 'التدفقات النقدية الفعلية من الأنشطة التشغيلية', cf.operatingRows, cf.operatingTotals),
    buildFlowSection('investing', 'التدفقات النقدية الفعلية من الأنشطة الاستثمارية', cf.investingRows, cf.investingTotals),
    buildFlowSection('financing', 'التدفقات النقدية الفعلية من الأنشطة التمويلية', cf.financingRows, cf.financingTotals),
  ];
  if (cf.unclassifiedRows.length) {
    sections.push(buildFlowSection(
      'unclassified',
      'تدفقات نقدية فعلية أخرى غير مصنفة',
      cf.unclassifiedRows,
      cf.unclassifiedTotals,
      'حركات نقدية فعلية لم تطابق قواعد التصنيف؛ لم يتم حذفها من التدفقات.',
    ));
  }

  const adjustmentRows = [
    {
      description: 'عجز نقدي مكتشف عند الإقفال (تخفيض النقدية)',
      adjustment_in: 0,
      adjustment_out: cf.adjustmentOut,
      net: -cf.adjustmentOut,
    },
    {
      description: 'زيادة نقدية مكتشفة عند الإقفال (زيادة النقدية)',
      adjustment_in: cf.adjustmentIn,
      adjustment_out: 0,
      net: cf.adjustmentIn,
    },
  ];
  sections.push(section(
    'cash_reconciliation_adjustments',
    'تسويات النقدية — ليست تدفقات نقدية فعلية',
    [
      { key: 'description', label: 'البند', kind: 'text' },
      { key: 'adjustment_in', label: 'زيادة تسوية (داخلة)', kind: 'money' },
      { key: 'adjustment_out', label: 'عجز تسوية (خارجة)', kind: 'money' },
      { key: 'net', label: 'الصافي', kind: 'money' },
    ],
    adjustmentRows,
    {
      totals: {
        adjustment_in: cf.adjustmentIn,
        adjustment_out: cf.adjustmentOut,
        net: cf.netReconciliationAdjustments,
      },
      notes_ar: 'فروق جلسات الإقفال النقدي هي تسويات مطابقة وليست مقبوضات أو مدفوعات تشغيلية أو استثمارية أو تمويلية.',
    },
  ));

  const ledgerRows = [
    { description: 'رصيد النقدية الدفتري أول الفترة (حساب 101)', amount: cf.openingLedgerCash },
    { description: 'صافي التدفقات النقدية الفعلية', amount: cf.netActualCashFlow },
    { description: 'صافي تسويات مطابقة النقدية (ليست تدفقات فعلية)', amount: cf.netReconciliationAdjustments },
    { description: 'صافي التغير في النقدية الدفترية', amount: cf.netChangeInLedgerCash },
    { description: 'رصيد النقدية الدفتري الختامي المحسوب', amount: cf.computedClosingLedger },
    { description: 'رصيد النقدية الدفتري الختامي (حساب 101)', amount: cf.closingLedgerCash },
    { description: 'الفرق', amount: cf.ledgerDifference },
  ];
  sections.push(section(
    'ledger_cash_reconciliation',
    'مطابقة النقدية الدفترية',
    [
      { key: 'description', label: 'البيان', kind: 'text' },
      { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
    ],
    ledgerRows,
    {
      totals: {
        opening_ledger_cash: cf.openingLedgerCash,
        net_actual_cash_flow: cf.netActualCashFlow,
        net_reconciliation_adjustments: cf.netReconciliationAdjustments,
        net_change_in_ledger_cash: cf.netChangeInLedgerCash,
        closing_ledger_cash: cf.closingLedgerCash,
        ledger_difference: cf.ledgerDifference,
      },
    },
  ));

  const { section: physicalSection, physicalStatus } = buildPhysicalCashSection(cf, ctx);
  sections.push(physicalSection);

  if (cf.bankInflow !== 0 || cf.bankOutflow !== 0) {
    sections.push(section(
      'bank_memo',
      'مذكرة البنك (102) — غير مشمولة في قائمة التدفقات النقدية',
      [
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'inflow', label: 'داخل', kind: 'money' },
        { key: 'outflow', label: 'خارج', kind: 'money' },
        { key: 'net', label: 'الصافي', kind: 'money' },
      ],
      [{
        description: 'حركة حساب البنك (102) خلال السنة',
        inflow: cf.bankInflow,
        outflow: cf.bankOutflow,
        net: cf.bankInflow - cf.bankOutflow,
      }],
      { totals: { inflow: cf.bankInflow, outflow: cf.bankOutflow, net: cf.bankInflow - cf.bankOutflow } },
    ));
  }

  return buildAnnualReport(ctx, 'annual_cash_flow', 'قائمة التدفقات النقدية السنوية', {
    sections,
    kpis: [
      kpi('operating_net', 'صافي التدفقات التشغيلية الفعلية', cf.operatingTotals.net),
      kpi('investing_net', 'صافي التدفقات الاستثمارية الفعلية', cf.investingTotals.net),
      kpi('financing_net', 'صافي التدفقات التمويلية الفعلية', cf.financingTotals.net),
      kpi('net_actual_cash_flow', 'صافي التدفقات النقدية الفعلية', cf.netActualCashFlow),
      kpi('net_reconciliation_adjustments', 'صافي تسويات المطابقة (ليست تدفقات)', cf.netReconciliationAdjustments),
      kpi('net_change_in_ledger_cash', 'صافي التغير في النقدية الدفترية', cf.netChangeInLedgerCash),
      kpi('closing_ledger_cash', 'رصيد النقدية الدفتري الختامي', cf.closingLedgerCash),
      kpi('physical_status', 'حالة التحقق المادي للنقدية', physicalStatus, 'text'),
    ],
    totals: {
      operating_inflow: cf.operatingTotals.inflow,
      operating_outflow: cf.operatingTotals.outflow,
      operating_net: cf.operatingTotals.net,
      investing_inflow: cf.investingTotals.inflow,
      investing_outflow: cf.investingTotals.outflow,
      investing_net: cf.investingTotals.net,
      financing_inflow: cf.financingTotals.inflow,
      financing_outflow: cf.financingTotals.outflow,
      financing_net: cf.financingTotals.net,
      unclassified_net: cf.unclassifiedTotals.net,
      net_actual_cash_flow: cf.netActualCashFlow,
      adjustment_in: cf.adjustmentIn,
      adjustment_out: cf.adjustmentOut,
      session_shortages: cf.sessionShortages,
      session_overages: cf.sessionOverages,
      net_reconciliation_adjustments: cf.netReconciliationAdjustments,
      opening_ledger_cash: cf.openingLedgerCash,
      closing_ledger_cash: cf.closingLedgerCash,
      net_change_in_ledger_cash: cf.netChangeInLedgerCash,
      ledger_difference: cf.ledgerDifference,
      counted_balance: cf.countedAmount,
      count_date: cf.countDate,
      bridge_residual: cf.bridgeResidual,
      bank_inflow: cf.bankInflow,
      bank_outflow: cf.bankOutflow,
    },
    notes_ar: 'الحركات الفعلية هي حركات حساب النقدية (101) التي لا تكون ناتجة عن جلسات الإقفال النقدي. فروق الإقفال النقدي تُعرض كتسويات مطابقة منفصلة ولا تُصنّف كتدفقات تشغيلية أو استثمارية أو تمويلية. الحركات غير النقدية (البيع والشراء والمصروفات بالآجل) لا تظهر في التدفقات.',
    warnings,
  });
}
