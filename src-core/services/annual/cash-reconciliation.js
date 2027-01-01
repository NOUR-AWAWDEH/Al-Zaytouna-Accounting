import { getUnclosedCashDays } from '../cash.js';
import { calculateAnnualCashFlow, buildPhysicalCashSection } from './cash-flow.js';
import { buildAnnualReport, kpi, section, sum } from './context.js';

const METHOD_AR = Object.freeze({
  actual: 'إغلاق فعلي',
  derived: 'إغلاق تقديري',
  combined: 'إغلاق مجمّع',
});

const STATUS_AR = Object.freeze({
  closed: 'مغلق',
  derived_unverified: 'تقديري غير موثّق بالعدّ',
});

export function generateAnnualCashReconciliation(db, ctx) {
  const cf = calculateAnnualCashFlow(db, ctx);
  const sessions = cf.sessions;
  const sessionRows = sessions.map((row) => ({
    date: row.session_date,
    opening_balance: Number(row.opening_balance),
    cash_receipts: Number(row.cash_receipts),
    cash_payments: Number(row.cash_payments),
    withdrawals: Number(row.withdrawals),
    expected_closing_balance: Number(row.expected_closing_balance),
    actual_counted_balance: row.actual_counted_balance === null || row.actual_counted_balance === undefined
      ? null : Number(row.actual_counted_balance),
    derived_balance: row.derived_balance === null || row.derived_balance === undefined
      ? null : Number(row.derived_balance),
    difference: Number(row.difference),
    closing_method: row.closing_method,
    closing_method_ar: METHOD_AR[row.closing_method] ?? row.closing_method,
    closing_status: row.closing_status,
    closing_status_ar: STATUS_AR[row.closing_status] ?? row.closing_status,
    late_label: Number(row.is_late) === 1 ? 'إقفال متأخر' : 'إقفال في يومه',
    is_late: Number(row.is_late) === 1,
  }));

  const methodRows = ['actual', 'derived', 'combined'].map((method) => {
    const list = sessionRows.filter((r) => r.closing_method === method);
    const shortage = list.reduce((s, r) => s + Math.max(r.difference, 0), 0);
    const overage = list.reduce((s, r) => s + Math.max(-r.difference, 0), 0);
    return {
      closing_method: method,
      closing_method_ar: METHOD_AR[method],
      count: list.length,
      sessions_with_difference: list.filter((r) => r.difference !== 0).length,
      shortage_total: shortage,
      overage_total: overage,
    };
  });
  const derivedSessions = sessionRows.filter((r) => r.closing_method === 'derived');
  const combinedSessions = sessionRows.filter((r) => r.closing_method === 'combined');
  const lastSession = db.prepare(`SELECT * FROM cash_sessions WHERE session_date <= ?
    ORDER BY session_date DESC LIMIT 1`).get(ctx.year_end);
  const yearEndClosed = Boolean(db.prepare('SELECT 1 AS x FROM cash_sessions WHERE session_date = ?').get(ctx.year_end));
  const unclosedDays = getUnclosedCashDays(db, ctx.year_end);
  const sessionsWithDifference = sessionRows.filter((r) => r.difference !== 0).length;

  // Sessions with adjustment rows (shortage/overage) and derived/combined details.
  const specialRows = [
    ...derivedSessions.map((r) => ({
      date: r.date,
      closing_method_ar: r.closing_method_ar,
      closing_status_ar: r.closing_status_ar,
      counted_balance: r.actual_counted_balance,
      derived_balance: r.derived_balance,
      difference: r.difference,
      notes_ar: 'إقفال تقديري غير موثق بالعدّ — ليس نقداً فعلياً معدوداً',
    })),
    ...combinedSessions.map((r) => ({
      date: r.date,
      closing_method_ar: r.closing_method_ar,
      closing_status_ar: r.closing_status_ar,
      counted_balance: r.actual_counted_balance,
      derived_balance: r.derived_balance,
      difference: r.difference,
      notes_ar: 'إقفال مجمّع يستوعب أياماً سابقة غير مغلقة في جلسة واحدة',
    })),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const { section: physicalSection, physicalStatus } = buildPhysicalCashSection(cf, ctx);

  const warnings = [
    'تسويات فروق الإقفال النقدي لا تُعرض كتدفقات نقدية فعلية؛ تُفصل التدفقات الفعلية عن تسويات المطابقة.',
    'الإقفال التقديري رصيد غير موثق بالعدّ ولا يُعتبر نقداً فعلياً معدوداً.',
  ];
  if (derivedSessions.length) warnings.push(`توجد ${derivedSessions.length} جلسة إقفال تقديري خلال السنة؛ راجع الأيام ذات الإقفال التقديري.`);
  if (unclosedDays.length) warnings.push(`توجد أيام نقدية غير مغلقة حتى نهاية السنة: ${unclosedDays.map((d) => d.date).join('، ')}.`);
  if (cf.sessionAdjustmentDiscrepancy) warnings.push('تحذير: مجموع فروق جلسات الإقفال لا يطابق قيود التسوية النقدية.');
  if (cf.ledgerDifference !== 0) warnings.push('تحذير: مطابقة النقدية الدفترية غير متطابقة.');
  if (cf.bridgeResidual !== null && cf.bridgeResidual !== 0) warnings.push('تحذير: مطابقة آخر جرد نقدي فعلي مع الرصيد الدفتري الختامي غير مطابقة.');
  if (!cf.countedSession) warnings.push('لا يوجد جرد نقدي فعلي مسجل حتى نهاية السنة.');
  else if (cf.countDate < ctx.year_end) warnings.push('آخر جرد نقدي فعلي يسبق نهاية السنة؛ رصيد نهاية السنة غير مؤكد بجرد فعلي.');

  return buildAnnualReport(ctx, 'annual_cash_reconciliation', 'ملخص التسوية النقدية السنوي', {
    sections: [
      section(
        'ledger_cash_summary',
        'ملخص النقدية الدفترية',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'رصيد النقدية الدفتري أول الفترة', amount: cf.openingLedgerCash },
          { description: 'صافي التدفقات النقدية الفعلية', amount: cf.netActualCashFlow },
          { description: 'صافي تسويات مطابقة النقدية', amount: cf.netReconciliationAdjustments },
          { description: 'صافي التغير في النقدية الدفترية', amount: cf.netChangeInLedgerCash },
          { description: 'رصيد النقدية الدفتري الختامي', amount: cf.closingLedgerCash },
        ],
        {
          totals: {
            opening_ledger_cash: cf.openingLedgerCash,
            net_actual_cash_flow: cf.netActualCashFlow,
            net_reconciliation_adjustments: cf.netReconciliationAdjustments,
            net_change_in_ledger_cash: cf.netChangeInLedgerCash,
            closing_ledger_cash: cf.closingLedgerCash,
          },
        },
      ),
      section(
        'cash_sessions',
        'جلسات الإقفال النقدي خلال السنة',
        [
          { key: 'date', label: 'التاريخ', kind: 'date' },
          { key: 'opening_balance', label: 'رصيد بداية اليوم', kind: 'money' },
          { key: 'cash_receipts', label: 'المقبوضات', kind: 'money' },
          { key: 'cash_payments', label: 'المدفوعات', kind: 'money' },
          { key: 'withdrawals', label: 'السحوبات', kind: 'money' },
          { key: 'expected_closing_balance', label: 'الرصيد المتوقع', kind: 'money' },
          { key: 'actual_counted_balance', label: 'النقد الفعلي المعدود', kind: 'money' },
          { key: 'derived_balance', label: 'المبلغ التقديري', kind: 'money' },
          { key: 'difference', label: 'الفرق النقدي', kind: 'money' },
          { key: 'closing_method_ar', label: 'طريقة الإقفال', kind: 'text' },
          { key: 'closing_status_ar', label: 'حالة الإقفال', kind: 'text' },
          { key: 'late_label', label: 'توقيت الإقفال', kind: 'text' },
        ],
        sessionRows,
        {
          totals: {
            cash_receipts: sum(sessionRows, 'cash_receipts'),
            cash_payments: sum(sessionRows, 'cash_payments'),
            withdrawals: sum(sessionRows, 'withdrawals'),
            difference: sum(sessionRows, 'difference'),
          },
          notes_ar: 'أعمدة النقد الفعلي المعدود تكون فارغة في الإغلاق التقديري؛ المبلغ التقديري لا يُعتبر نقداً فعلياً.',
        },
      ),
      section(
        'closing_method_summary',
        'ملخص طرق الإقفال النقدي',
        [
          { key: 'closing_method_ar', label: 'طريقة الإقفال', kind: 'text' },
          { key: 'count', label: 'عدد الجلسات', kind: 'number' },
          { key: 'sessions_with_difference', label: 'جلسات بها فروق', kind: 'number' },
          { key: 'shortage_total', label: 'إجمالي العجز', kind: 'money' },
          { key: 'overage_total', label: 'إجمالي الزيادة', kind: 'money' },
        ],
        methodRows,
        {
          totals: {
            count: sum(methodRows, 'count'),
            sessions_with_difference: sum(methodRows, 'sessions_with_difference'),
            shortage_total: sum(methodRows, 'shortage_total'),
            overage_total: sum(methodRows, 'overage_total'),
          },
        },
      ),
      section(
        'adjustments_analysis',
        'تحليل فروق التسوية النقدية (ليست تدفقات فعلية)',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'إجمالي العجز النقدي المكتشف عند الإقفال (تخفيض النقدية)', amount: cf.adjustmentOut },
          { description: 'إجمالي الزيادة النقدية المكتشفة عند الإقفال (زيادة النقدية)', amount: cf.adjustmentIn },
          { description: 'صافي تسويات المطابقة النقدية', amount: cf.netReconciliationAdjustments },
          { description: `عدد الجلسات التي بها فروق: ${sessionsWithDifference}`, amount: null },
        ],
        {
          totals: {
            shortage_total: cf.adjustmentOut,
            overage_total: cf.adjustmentIn,
            net_adjustments: cf.netReconciliationAdjustments,
            sessions_with_difference: sessionsWithDifference,
          },
        },
      ),
      section(
        'derived_and_combined_sessions',
        'الجلسات التقديرية والمجمّعة (تفصيل منفصل)',
        [
          { key: 'date', label: 'التاريخ', kind: 'date' },
          { key: 'closing_method_ar', label: 'طريقة الإقفال', kind: 'text' },
          { key: 'closing_status_ar', label: 'حالة الإقفال', kind: 'text' },
          { key: 'counted_balance', label: 'النقد المعدود', kind: 'money' },
          { key: 'derived_balance', label: 'الرصيد التقديري', kind: 'money' },
          { key: 'difference', label: 'الفرق', kind: 'money' },
          { key: 'notes_ar', label: 'ملاحظات', kind: 'text' },
        ],
        specialRows,
        {
          notes_ar: 'الجلسات المجمّعة تمثل أياماً سابقة غير مغلقة تم استيعابها في جلسة واحدة؛ لا يمكن إقفال تلك الأيام منفصلة لاحقاً. الجلسات التقديرية ليست عدّاً فعلياً للنقد.',
        },
      ),
      physicalSection,
      section(
        'coverage',
        'التغطية والأيام غير المغلقة',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'value', label: 'القيمة / الحالة', kind: 'text' },
        ],
        [
          { description: 'آخر جلسة إقفال حتى نهاية السنة', value: lastSession ? lastSession.session_date : 'لا توجد' },
          { description: 'عدد جلسات السنة', value: String(sessionRows.length) },
          { description: 'جلسات إقفال تقديري', value: String(derivedSessions.length) },
          { description: 'جلسات إقفال مجمّع', value: String(combinedSessions.length) },
          { description: 'هل تاريخ نهاية السنة مقفل؟', value: yearEndClosed ? 'نعم' : 'لا' },
          { description: 'عدد الأيام غير المغلقة حتى نهاية السنة', value: String(unclosedDays.length) },
          { description: 'حالة التحقق المادي من النقدية', value: physicalStatus },
        ],
        {
          totals: {
            sessions_count: sessionRows.length,
            derived_count: derivedSessions.length,
            combined_count: combinedSessions.length,
            unclosed_count: unclosedDays.length,
            year_end_closed: yearEndClosed,
            last_session_date: lastSession?.session_date ?? null,
          },
        },
      ),
    ],
    kpis: [
      kpi('sessions_count', 'عدد جلسات الإقفال', sessionRows.length, 'number'),
      kpi('derived_count', 'الجلسات التقديرية', derivedSessions.length, 'number'),
      kpi('unclosed_count', 'الأيام غير المغلقة', unclosedDays.length, 'number'),
      kpi('difference', 'مجموع فروق الجلسات', sum(sessionRows, 'difference')),
      kpi('closing_ledger_cash', 'رصيد النقدية الدفتري الختامي', cf.closingLedgerCash),
    ],
    totals: {
      sessions_count: sessionRows.length,
      actual_count: methodRows.find((r) => r.closing_method === 'actual')?.count ?? 0,
      derived_count: derivedSessions.length,
      combined_count: combinedSessions.length,
      sessions_with_difference: sessionsWithDifference,
      shortage_total: cf.adjustmentOut,
      overage_total: cf.adjustmentIn,
      net_adjustments: cf.netReconciliationAdjustments,
      unclosed_count: unclosedDays.length,
      closing_ledger_cash: cf.closingLedgerCash,
      counted_balance: cf.countedAmount,
      bridge_residual: cf.bridgeResidual,
    },
    notes_ar: 'يفصل هذا الملخص بين حركات النقدية الفعلية وتسجيلات التسوية النقدية، ويعرض الجلسات الفعلية والتقديرية والمجمّعة وآخر جرد فعلي والرصيد التقديري. الرصيد التقديري غير موثق بالعدّ.',
    warnings,
    extra: unclosedDays.length ? { unclosed_days: unclosedDays } : {},
  });
}
