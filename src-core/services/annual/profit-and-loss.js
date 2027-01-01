import { getPeriodTrialBalance } from '../../accounting/journal.js';
import { CODE } from '../../db/accounts.js';
import { buildAnnualReport, kpi, section, sum } from './context.js';

/**
 * Shared annual P&L calculator. Gross profit uses ONLY account 401 minus
 * account 501; non-repayable support/other income (402) is kept separate below
 * gross profit. Closing entries (`year_end_close`) are excluded so a closed
 * year still reports its original revenue and expenses.
 */
export function calculateProfitAndLoss(db, from, to) {
  const tb = getPeriodTrialBalance(db, from, to, { excludeYearEndClose: true });
  const byCode = new Map(tb.map((a) => [a.code, a]));
  const salesRevenue = -(byCode.get(CODE.SALES_REVENUE)?.balance ?? 0);
  const otherIncome = -(byCode.get(CODE.OTHER_INCOME)?.balance ?? 0);
  const cogs = (byCode.get(CODE.COGS)?.balance ?? 0);

  const operatingExpenseRows = tb
    .filter((a) => a.type === 'expense' && a.code !== CODE.COGS)
    .map((a) => ({ code: a.code, description: a.name_ar, amount: Number(a.balance) }))
    .filter((a) => a.amount !== 0);
  const operatingExpenses = sum(operatingExpenseRows, 'amount');
  const grossProfit = salesRevenue - cogs;
  const operatingResult = grossProfit - operatingExpenses;
  const netResult = operatingResult + otherIncome;

  return {
    from,
    to,
    sales_revenue: salesRevenue,
    cogs,
    cogs_recorded: cogs > 0,
    gross_profit: grossProfit,
    other_income: otherIncome,
    operating_expense_rows: operatingExpenseRows,
    operating_expenses: operatingExpenses,
    operating_result: operatingResult,
    net_result: netResult,
    total_revenue: salesRevenue + otherIncome,
    total_expenses: cogs + operatingExpenses,
    accounts: tb,
  };
}

export const COGS_NOTE_EMPTY = 'تنبيه: لا توجد قيود على حساب تكلفة البضاعة المباعة (501) حتى تاريخ التقرير. سجّل استهلاك المخزون من صفحة المشتريات ليُخصم من المخزون ويظهر في مجمل الربح. يُعرض الهالك والفاقد (514) ضمن المصروفات التشغيلية وليس ضمن تكلفة البضاعة المباعة.';

export const COGS_NOTE_RECORDED = 'تُحتسب تكلفة البضاعة المباعة من القيود المسجلة على حساب 501 فقط، ومجمل الربح = إيرادات المبيعات (401) − تكلفة البضاعة المباعة (501). يُعرض الدعم والإيرادات الأخرى (402) بشكل منفصل أسفل مجمل الربح ولا يدخل في هامش الربح الإجمالي. القيود على 501 تعتمد على استهلاك يدوي غير مرتبط بالإنتاج أو الكميات المبيعة.';

export function generateAnnualProfitAndLoss(db, ctx) {
  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const rows = [
    {
      section: 'إيرادات المبيعات',
      code: CODE.SALES_REVENUE,
      description: 'إيرادات المبيعات (401)',
      amount: pnl.sales_revenue,
      kind: 'line',
    },
    {
      section: 'تكلفة البضاعة المباعة',
      code: CODE.COGS,
      description: 'تكلفة البضاعة المباعة (501)',
      amount: pnl.cogs,
      kind: 'line',
    },
    {
      section: 'مجمل الربح',
      code: '',
      description: 'مجمل الربح = 401 − 501',
      amount: pnl.gross_profit,
      kind: 'subtotal',
    },
    {
      section: 'إيرادات أخرى (لا تدخل في مجمل الربح)',
      code: CODE.OTHER_INCOME,
      description: 'دعم غير قابل للرد وإيرادات أخرى (402)',
      amount: pnl.other_income,
      kind: 'line',
    },
    ...pnl.operating_expense_rows.map((row) => ({
      section: 'مصروفات تشغيلية',
      code: row.code,
      description: row.description,
      amount: row.amount,
      kind: 'line',
    })),
    {
      section: 'إجمالي المصروفات التشغيلية',
      code: '',
      description: 'مجموع المصروفات التشغيلية (502–514 عدا 501)',
      amount: pnl.operating_expenses,
      kind: 'subtotal',
    },
    {
      section: 'النتيجة التشغيلية',
      code: '',
      description: 'النتيجة التشغيلية = مجمل الربح − المصروفات التشغيلية',
      amount: pnl.operating_result,
      kind: 'subtotal',
    },
    {
      section: 'صافي الربح / (الخسارة)',
      code: '',
      description: 'صافي الربح / (الخسارة) = النتيجة التشغيلية + الإيرادات الأخرى (402)',
      amount: pnl.net_result,
      kind: 'total',
    },
  ];
  const notes = pnl.cogs_recorded ? COGS_NOTE_RECORDED : COGS_NOTE_EMPTY;
  const warnings = [
    pnl.cogs_recorded
      ? 'تحذير: 501 يعتمد على قيود استهلاك يدوية وغير مرتبط بالإنتاج أو الكميات المبيعة؛ قد يكون مجمل الربح غير دقيق.'
      : 'تحذير: لا توجد قيود على 501؛ مجمل الربح يعكس إيرادات المبيعات كاملة دون تكلفة بضاعة مباعة.',
    'الدعم والإيرادات الأخرى (402) ليست مبيعات ولا تدخل في مجمل الربح؛ القروض ورأس المال ليست إيرادات.',
  ];
  return buildAnnualReport(ctx, 'annual_profit_and_loss', 'قائمة الدخل السنوية', {
    sections: [
      section(
        'income_statement',
        'قائمة الدخل',
        [
          { key: 'section', label: 'القسم', kind: 'text' },
          { key: 'code', label: 'رقم الحساب', kind: 'text' },
          { key: 'description', label: 'البند', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        rows,
        {
          totals: {
            sales_revenue: pnl.sales_revenue,
            cogs: pnl.cogs,
            gross_profit: pnl.gross_profit,
            other_income: pnl.other_income,
            operating_expenses: pnl.operating_expenses,
            operating_result: pnl.operating_result,
            net_result: pnl.net_result,
          },
        },
      ),
    ],
    kpis: [
      kpi('sales_revenue', 'إيرادات المبيعات (401)', pnl.sales_revenue),
      kpi('cogs', 'تكلفة البضاعة المباعة (501)', pnl.cogs),
      kpi('gross_profit', 'مجمل الربح', pnl.gross_profit),
      kpi('other_income', 'دعم وإيرادات أخرى (402)', pnl.other_income),
      kpi('operating_expenses', 'المصروفات التشغيلية', pnl.operating_expenses),
      kpi('net_result', 'صافي الربح / (الخسارة)', pnl.net_result),
    ],
    totals: {
      sales_revenue: pnl.sales_revenue,
      cogs: pnl.cogs,
      gross_profit: pnl.gross_profit,
      other_income: pnl.other_income,
      operating_expenses: pnl.operating_expenses,
      operating_result: pnl.operating_result,
      net_result: pnl.net_result,
      cogs_recorded: pnl.cogs_recorded,
    },
    notes_ar: notes,
    warnings,
  });
}
