import { getPeriodTrialBalance, getRawBalance } from '../../accounting/journal.js';
import { buildAnnualReport, dayBefore, kpi, section, sum } from './context.js';

export const AR_DISCLOSURE_AR = 'لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات. لا يتتبع النظام العملاء ولا يسجل تحصيل المبيعات الآجلة أو تخصيص الدفعات عليها؛ لذلك لا يمكن إثبات أن رصيد أي بيع آجل ما زال قائماً، ولا تحديد أعمار الذمم حسب العميل. الأرقام المعروضة هي أرصدة ضبط دفترية وسجلات مبيعات آجلة وسلف قابلة للاسترداد، وليست كشف ذمم مؤكداً.';

const WITHDRAWAL_TYPE_AR = Object.freeze({
  owner_personal: 'سحب شخصي للمالك',
  family: 'سحب عائلي',
  other: 'سحب آخر',
});

export function generateAnnualReceivables(db, ctx) {
  const openingDate = dayBefore(ctx.year_start);
  const accounts = db.prepare(`SELECT code, name_ar FROM accounts WHERE code IN ('103', '1031') ORDER BY code`).all();
  const periodTb = getPeriodTrialBalance(db, ctx.year_start, ctx.year_end, { excludeYearEndClose: true });
  const periodByCode = new Map(periodTb.map((a) => [a.code, a]));
  const controlRows = accounts.map((account) => {
    const opening = getRawBalance(db, account.code, openingDate);
    const period = periodByCode.get(account.code);
    const debit = Number(period?.total_debit ?? 0);
    const credit = Number(period?.total_credit ?? 0);
    const closing = getRawBalance(db, account.code, ctx.year_end);
    return {
      account_code: account.code,
      account_name: account.name_ar,
      opening_balance: opening,
      period_debit: debit,
      period_credit: credit,
      closing_balance: closing,
    };
  });
  const controlClosing = sum(controlRows, 'closing_balance');

  const creditSales = db.prepare(`SELECT sale_date AS date, amount, product_name, notes
    FROM sales
    WHERE is_voided = 0 AND payment_method = 'credit' AND sale_date <= ?
    ORDER BY sale_date, id`).all(ctx.year_end).map((row) => ({
    date: row.date,
    amount: Number(row.amount),
    product_name: row.product_name || 'بدون اسم',
    party: 'غير محدد',
    notes: row.notes || '',
  }));
  const creditSalesTotal = sum(creditSales, 'amount');

  const withdrawals = db.prepare(`SELECT * FROM withdrawals
    WHERE is_voided = 0 AND recoverable = 1 AND withdrawal_date <= ?
    ORDER BY withdrawal_date, id`).all(ctx.year_end);
  const settlementStmt = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
    FROM withdrawal_settlements WHERE withdrawal_id = ? AND settlement_date <= ?`);
  const advanceRows = withdrawals.map((row) => {
    const settledToDate = Number(settlementStmt.get(row.id, ctx.year_end).total);
    return {
      date: row.withdrawal_date,
      beneficiary: row.beneficiary || 'غير محدد',
      withdrawal_type: row.withdrawal_type,
      type_label: WITHDRAWAL_TYPE_AR[row.withdrawal_type] ?? row.withdrawal_type,
      original_amount: Number(row.amount),
      settled_to_date: settledToDate,
      outstanding: Number(row.amount) - settledToDate,
    };
  });
  const advancesOutstanding = sum(advanceRows, 'outstanding');
  const composedTotal = creditSalesTotal + advancesOutstanding;
  const reconciliationDifference = controlClosing - composedTotal;

  const warnings = [
    AR_DISCLOSURE_AR,
    'سجلات المبيعات الآجلة لا تُعرض كأرصدة عملاء مؤكدة ولا تُصنّف حسب الأعمار؛ لا يوجد تتبع للعملاء أو تخصيص للتحصيلات.',
    'الرصيد القائم للسلف القابلة للاسترداد محسوب من التسويات المؤرخة حتى نهاية السنة وليس من الرصيد الحالي المسجل.',
  ];
  if (reconciliationDifference !== 0) {
    warnings.push('تحذير: رصيد ضبط الذمم المدينة لا يطابق مجموع سجلات المبيعات الآجلة والسلف القابلة للاسترداد القائمة؛ الفرق قد يعود لقيود يدوية أو تسويات غير مرتبطة، ولا يثبت وجود ذمة مستحقة لعميل معين.');
  }
  if (controlClosing < 0) warnings.push('تحذير: رصيد الذمم المدينة الدفتري سالب؛ راجع القيود.');

  return buildAnnualReport(ctx, 'annual_receivables', 'تقرير الذمم المدينة — ضوابط وسجلات', {
    sections: [
      section(
        'ledger_control_balances',
        'أرصدة الضبط الدفترية (حسابات 103 و1031)',
        [
          { key: 'account_code', label: 'رقم الحساب', kind: 'text' },
          { key: 'account_name', label: 'اسم الحساب', kind: 'text' },
          { key: 'opening_balance', label: 'رصيد أول الفترة', kind: 'money' },
          { key: 'period_debit', label: 'مدين الفترة', kind: 'money' },
          { key: 'period_credit', label: 'دائن الفترة', kind: 'money' },
          { key: 'closing_balance', label: 'الرصيد الختامي', kind: 'money' },
        ],
        controlRows,
        {
          totals: {
            opening_balance: sum(controlRows, 'opening_balance'),
            period_debit: sum(controlRows, 'period_debit'),
            period_credit: sum(controlRows, 'period_credit'),
            closing_balance: controlClosing,
          },
          notes_ar: 'أرصدة ضبط دفترية تراكمية حتى نهاية السنة؛ 1031 حساب فرعي مستقل ضمن 103.',
        },
      ),
      section(
        'credit_sales_records',
        'سجلات المبيعات الآجلة — سجلات بيع فقط وليست أرصدة عملاء مؤكدة',
        [
          { key: 'date', label: 'التاريخ', kind: 'date' },
          { key: 'amount', label: 'مبلغ البيع الآجل', kind: 'money' },
          { key: 'product_name', label: 'المنتج (اختياري)', kind: 'text' },
          { key: 'party', label: 'العميل', kind: 'text' },
          { key: 'notes', label: 'ملاحظات', kind: 'text' },
        ],
        creditSales,
        {
          totals: { amount: creditSalesTotal, count: creditSales.length },
          notes_ar: 'هذه سجلات مبيعات آجلة فقط. لا يتتبع النظام العملاء ولا التحصيلات ولا تخصيص الدفعات، لذلك لا يمكن إثبات أن أي بيع ما زال مستحقاً ولا تحديد أعمار الذمم حسب العميل.',
        },
      ),
      section(
        'recoverable_advances',
        'السلف القابلة للاسترداد حتى نهاية السنة',
        [
          { key: 'date', label: 'التاريخ', kind: 'date' },
          { key: 'beneficiary', label: 'المستفيد', kind: 'text' },
          { key: 'type_label', label: 'نوع السحب', kind: 'text' },
          { key: 'original_amount', label: 'المبلغ الأصلي', kind: 'money' },
          { key: 'settled_to_date', label: 'المسترد حتى نهاية السنة', kind: 'money' },
          { key: 'outstanding', label: 'القائم في نهاية السنة', kind: 'money' },
        ],
        advanceRows,
        {
          totals: {
            original_amount: sum(advanceRows, 'original_amount'),
            settled_to_date: sum(advanceRows, 'settled_to_date'),
            outstanding: advancesOutstanding,
          },
          notes_ar: 'الرصيد القائم محسوب من تسويات الاسترداد المؤرخة حتى نهاية السنة، وليس من المبلغ المسترد الحالي المسجل.',
        },
      ),
      section(
        'ar_reconciliation_memo',
        'مذكرة تسوية الذمم المدينة',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'رصيد الضبط الدفتري الختامي (103 + 1031)', amount: controlClosing },
          { description: 'إجمالي سجلات المبيعات الآجلة', amount: creditSalesTotal },
          { description: 'إجمالي السلف القابلة للاسترداد القائمة', amount: advancesOutstanding },
          { description: 'مجموع السجلات المركّبة', amount: composedTotal },
          { description: 'الفرق', amount: reconciliationDifference },
        ],
        {
          totals: {
            control_closing: controlClosing,
            credit_sales_total: creditSalesTotal,
            advances_outstanding: advancesOutstanding,
            composed_total: composedTotal,
            difference: reconciliationDifference,
          },
          notes_ar: 'حتى إذا كان الفرق صفراً فإن ذلك لا يثبت أن بيعاً آجلاً معيناً ما زال غير محصّل أو قابلاً للتحصيل؛ لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات.',
        },
      ),
    ],
    kpis: [
      kpi('control_closing', 'رصيد الضبط الدفتري (103 + 1031)', controlClosing),
      kpi('credit_sales_total', 'إجمالي سجلات المبيعات الآجلة', creditSalesTotal),
      kpi('advances_outstanding', 'السلف القابلة للاسترداد القائمة', advancesOutstanding),
      kpi('difference', 'فرق التسوية', reconciliationDifference),
    ],
    totals: {
      control_closing: controlClosing,
      credit_sales_total: creditSalesTotal,
      advances_outstanding: advancesOutstanding,
      composed_total: composedTotal,
      difference: reconciliationDifference,
    },
    notes_ar: AR_DISCLOSURE_AR,
    warnings,
  });
}
