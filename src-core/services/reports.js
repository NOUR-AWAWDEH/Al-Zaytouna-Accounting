import { getCashBalance, getPeriodTrialBalance, getTrialBalance } from '../accounting/journal.js';
import { CODE, WASTAGE_CATEGORY_AR } from '../db/accounts.js';
import { errors } from '../errors.js';
import { dateRangeFilter, normalizeText } from './helpers.js';
import { creditorStatement } from './liabilities.js';
import { resolveFiscalYearRange } from './fiscal-years.js';

/** Resolves report date presets into {from, to} ISO dates. */
export function resolveDateRange({ preset = 'today', from = null, to = null, today = new Date().toISOString().slice(0, 10) } = {}) {
  const [y, m, d] = today.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'week': {
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
      const start = new Date(Date.UTC(y, m - 1, d - dow));
      return { from: fmt(start), to: today };
    }
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'year':
      return { from: `${y}-01-01`, to: today };
    case 'custom':
      return { from: from || `${y}-01-01`, to: to || today };
    default:
      throw errors.invalidDatePreset();
  }
}

export const REPORT_LIST = Object.freeze([
  { key: 'daily_sales', title_ar: 'تقرير المبيعات اليومي' },
  { key: 'monthly_sales', title_ar: 'تقرير المبيعات الشهري' },
  { key: 'sales_breakdown', title_ar: 'تفصيل المبيعات' },
  { key: 'purchases', title_ar: 'تقرير المشتريات' },
  { key: 'supplier_purchases', title_ar: 'ملخص مشتريات الموردين' },
  { key: 'expenses', title_ar: 'تقرير المصروفات' },
  { key: 'owner_withdrawals', title_ar: 'تقرير سحوبات المالك' },
  { key: 'family_withdrawals', title_ar: 'تقرير سحوبات العائلة' },
  { key: 'funding', title_ar: 'تقرير التمويل والدعم' },
  { key: 'liabilities', title_ar: 'تقرير الالتزامات والديون' },
  { key: 'creditor_statement', title_ar: 'كشف حساب دائن' },
  { key: 'cash_flow', title_ar: 'تقرير تدفق النقدية' },
  { key: 'cash_reconciliation', title_ar: 'تقرير التسوية النقدية' },
  { key: 'profit_and_loss', title_ar: 'قائمة الدخل والأرباح والخسائر' },
  { key: 'financial_position', title_ar: 'المركز المالي' },
  { key: 'inventory_purchases', title_ar: 'تقرير المخزون والمشتريات' },
  { key: 'wastage', title_ar: 'تقرير الهالك والفاقد' },
]);

const sum = (rows, key) => rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0);

const DEBT_TYPE_AR = Object.freeze({
  supplier: 'دين مورد',
  loan: 'قرض',
  repayable_funding: 'تمويل قابل للرد',
  accrued_expense: 'مصروف مستحق',
  other: 'التزام آخر',
});

function buildReport(title, columns, rows, totals = {}, notesAr = '') {
  return { title_ar: title, columns, rows, totals, notes_ar: notesAr };
}

const COL = {
  date: { key: 'date', label: 'التاريخ' },
  type: { key: 'type', label: 'النوع' },
  description: { key: 'description', label: 'البيان' },
  party: { key: 'party', label: 'الاسم / الجهة' },
  amount: { key: 'amount', label: 'المبلغ (شيكل)' },
  cash: { key: 'cash', label: 'نقدي' },
  credit: { key: 'credit', label: 'بالآجل' },
  notes: { key: 'notes', label: 'ملاحظات' },
};

export function generateReport(db, key, options = {}) {
  const hasFiscalYear = options.fiscal_year !== undefined && options.fiscal_year !== null && options.fiscal_year !== '';
  const fiscalYear = hasFiscalYear ? resolveFiscalYearRange(db, options.fiscal_year) : null;
  const range = fiscalYear
    ? { from: fiscalYear.year_start, to: fiscalYear.year_end }
    : (options.range ?? resolveDateRange(options));
  const report = (...args) => ({
    ...buildReport(...args),
    period: range,
    key,
    ...(fiscalYear ? { fiscal_year: fiscalYear.year } : {}),
  });
  const salesRange = dateRangeFilter('sale_date', range);
  const purchaseRange = dateRangeFilter('purchase_date', range);
  const expenseRange = dateRangeFilter('expense_date', range);
  const fundingRange = dateRangeFilter('funding_date', range);
  const withdrawalRange = dateRangeFilter('withdrawal_date', range);
  const debtRange = dateRangeFilter('debt_date', range);
  const wastageRange = dateRangeFilter('w.waste_date', range);
  const sessionRange = dateRangeFilter('session_date', range);
  const cashRange = dateRangeFilter('entry_date', range);

  switch (key) {
    case 'daily_sales': {
      const rows = db.prepare(`SELECT sale_date AS date,
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0) AS cash,
        COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN amount ELSE 0 END), 0) AS credit,
        COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS count
        FROM sales WHERE is_voided = 0 ${salesRange.sql}
        GROUP BY sale_date ORDER BY sale_date`).all(...salesRange.params);
      return report('تقرير المبيعات اليومي',
        [COL.date, { key: 'count', label: 'عدد العمليات' }, COL.cash, COL.credit, COL.amount],
        rows, { amount: sum(rows, 'amount'), cash: sum(rows, 'cash'), credit: sum(rows, 'credit') });
    }
    case 'monthly_sales': {
      const rows = db.prepare(`SELECT substr(sale_date, 1, 7) AS date,
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0) AS cash,
        COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN amount ELSE 0 END), 0) AS credit,
        COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS count
        FROM sales WHERE is_voided = 0 ${salesRange.sql}
        GROUP BY substr(sale_date, 1, 7) ORDER BY date`).all(...salesRange.params);
      return report('تقرير المبيعات الشهري',
        [{ key: 'date', label: 'الشهر' }, { key: 'count', label: 'عدد العمليات' }, COL.cash, COL.credit, COL.amount],
        rows, { amount: sum(rows, 'amount'), cash: sum(rows, 'cash'), credit: sum(rows, 'credit') });
    }
    case 'sales_breakdown': {
      const rows = db.prepare(`SELECT sale_date AS date,
        CASE WHEN payment_method = 'cash' THEN 'نقداً' ELSE 'بالآجل' END AS type,
        amount, notes
        FROM sales WHERE is_voided = 0 ${salesRange.sql}
        ORDER BY sale_date DESC, id DESC`).all(...salesRange.params);
      const cash = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM sales WHERE is_voided=0 AND payment_method='cash' ${salesRange.sql}`).get(...salesRange.params).s;
      const credit = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM sales WHERE is_voided=0 AND payment_method='credit' ${salesRange.sql}`).get(...salesRange.params).s;
      return report('تفصيل المبيعات',
        [COL.date, COL.type, COL.amount, COL.notes],
        rows,
        { amount: sum(rows, 'amount'), cash: Number(cash), credit: Number(credit), count: rows.length },
        'يعرض هذا التقرير تفاصيل عمليات البيع المسجلة. عند إضافة تصنيف/أصناف للمبيعات مستقبلاً يمكن توسيعه لتقرير مبيعات حسب الصنف.');
    }
    case 'purchases': {
      const rows = db.prepare(`SELECT purchase_date AS date, supplier AS party, total_amount AS amount,
        CASE WHEN payment_method = 'cash' THEN 'نقدي' ELSE 'بالآجل' END AS type, notes
        FROM purchases WHERE is_voided = 0 ${purchaseRange.sql} ORDER BY purchase_date DESC, id DESC`).all(...purchaseRange.params);
      return report('تقرير المشتريات',
        [COL.date, COL.party, COL.type, COL.amount, COL.notes],
        rows, { amount: sum(rows, 'amount') });
    }
    case 'supplier_purchases': {
      const rows = db.prepare(`SELECT COALESCE(NULLIF(TRIM(supplier), ''), 'مورد غير محدد') AS party,
        COUNT(*) AS count,
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total_amount ELSE 0 END), 0) AS cash,
        COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN total_amount ELSE 0 END), 0) AS credit,
        COALESCE(SUM(total_amount), 0) AS amount
        FROM purchases WHERE is_voided = 0 ${purchaseRange.sql}
        GROUP BY COALESCE(NULLIF(TRIM(supplier), ''), 'مورد غير محدد')
        ORDER BY amount DESC, party`).all(...purchaseRange.params);
      return report('ملخص مشتريات الموردين',
        [COL.party, { key: 'count', label: 'عدد الفواتير' }, COL.cash, COL.credit, COL.amount],
        rows, { amount: sum(rows, 'amount'), cash: sum(rows, 'cash'), credit: sum(rows, 'credit') });
    }
    case 'expenses': {
      const rows = db.prepare(`SELECT expense_date AS date, category AS type, description AS description,
        CASE WHEN payment_method = 'cash' THEN 'نقدي' ELSE 'بالآجل' END AS party, amount
        FROM expenses WHERE is_voided = 0 ${expenseRange.sql} ORDER BY expense_date DESC, id DESC`).all(...expenseRange.params);
      return report('تقرير المصروفات',
        [COL.date, COL.type, COL.description, COL.party, COL.amount],
        rows, { amount: sum(rows, 'amount') });
    }
    case 'owner_withdrawals': {
      const rows = db.prepare(`SELECT withdrawal_date AS date, beneficiary AS party, description,
        CASE WHEN recoverable = 1 THEN 'سلفة مستردة' ELSE 'سحب نهائي' END AS type,
        amount, settled_amount, amount - settled_amount AS outstanding
        FROM withdrawals WHERE is_voided = 0 AND withdrawal_type = 'owner_personal' ${withdrawalRange.sql}
        ORDER BY withdrawal_date DESC, id DESC`).all(...withdrawalRange.params);
      return report('تقرير سحوبات المالك',
        [COL.date, COL.party, COL.type, COL.description, COL.amount, { key: 'outstanding', label: 'المتبقي للاسترداد' }],
        rows, { amount: sum(rows, 'amount'), outstanding: sum(rows, 'outstanding') });
    }
    case 'family_withdrawals': {
      const rows = db.prepare(`SELECT withdrawal_date AS date, beneficiary AS party, description,
        CASE WHEN recoverable = 1 THEN 'سلفة / ذمة مستردة' ELSE 'سحب عائلي نهائي' END AS type,
        amount, settled_amount, amount - settled_amount AS outstanding
        FROM withdrawals WHERE is_voided = 0 AND withdrawal_type = 'family' ${withdrawalRange.sql}
        ORDER BY withdrawal_date DESC, id DESC`).all(...withdrawalRange.params);
      return report('تقرير سحوبات العائلة',
        [COL.date, COL.party, COL.type, COL.description, COL.amount, { key: 'outstanding', label: 'المتبقي للاسترداد' }],
        rows, { amount: sum(rows, 'amount'), outstanding: sum(rows, 'outstanding') },
        'تُفصل السحوبات النهائية (حقوق ملكية) عن السلف القابلة للاسترداد (ذمم مدينة).');
    }
    case 'funding': {
      const rows = db.prepare(`SELECT funding_date AS date, source_name AS party,
        funding_type AS type, CASE WHEN repayable = 1 THEN 'قابل للرد' ELSE 'غير قابل للرد' END AS classification,
        amount, notes FROM funding WHERE is_voided = 0 ${fundingRange.sql} ORDER BY funding_date DESC, id DESC`).all(...fundingRange.params);
      return report('تقرير التمويل والدعم',
        [COL.date, COL.party, COL.type, { key: 'classification', label: 'التصنيف' }, COL.amount, COL.notes],
        rows, { amount: sum(rows, 'amount') },
        'القروض تُسجّل كخصوم ولا تُعتبر إيرادات مبيعات أو أرباحاً.');
    }
    case 'liabilities': {
      const rows = db.prepare(`SELECT debt_date AS date, creditor_name AS party, debt_type AS type,
        original_amount AS amount, amount_paid, remaining_balance AS outstanding, due_date
        FROM liabilities WHERE is_voided = 0 ${debtRange.sql} ORDER BY remaining_balance DESC, debt_date`).all(...debtRange.params);
      return report('تقرير الالتزامات والديون',
        [COL.date, COL.party, COL.type, COL.amount, { key: 'amount_paid', label: 'المدفوع' },
          { key: 'outstanding', label: 'المتبقي' }, { key: 'due_date', label: 'تاريخ الاستحقاق' }],
        rows, { amount: sum(rows, 'amount'), amount_paid: sum(rows, 'amount_paid'), outstanding: sum(rows, 'outstanding') });
    }
    case 'creditor_statement': {
      const creditorName = normalizeText(options.creditor_name ?? options.creditorName ?? options.creditor ?? '');
      const creditors = db.prepare(`SELECT DISTINCT creditor_name FROM liabilities WHERE is_voided = 0 ORDER BY creditor_name`).all().map((r) => r.creditor_name);
      if (!creditorName) {
        const summaryRows = db.prepare(`SELECT creditor_name AS party,
            COUNT(*) AS count,
            COALESCE(SUM(original_amount),0) AS amount,
            COALESCE(SUM(amount_paid),0) AS amount_paid,
            COALESCE(SUM(remaining_balance),0) AS outstanding
          FROM liabilities WHERE is_voided = 0 GROUP BY creditor_name ORDER BY outstanding DESC, party`).all();
        const r = report('كشف حساب دائن',
          [{ key: 'party', label: 'الدائن' }, { key: 'count', label: 'عدد الالتزامات' },
            { key: 'amount', label: 'إجمالي الدين' }, { key: 'amount_paid', label: 'المدفوع' },
            { key: 'outstanding', label: 'المتبقي' }],
          summaryRows,
          { amount: sum(summaryRows, 'amount'), amount_paid: sum(summaryRows, 'amount_paid'), outstanding: sum(summaryRows, 'outstanding') },
          'اختر دائناً من حقل "الدائن" لعرض كشف حساب تفصيلي مع تصفية التاريخ والرصيد. يُعرض هنا ملخص جميع الدائنين.');
        r.meta = { creditors };
        return r;
      }
      const st = creditorStatement(db, creditorName);
      const inRange = (date) => (!range.from || date >= range.from) && (!range.to || date <= range.to);
      const beforeFrom = (date) => Boolean(range.from && date < range.from);
      const openingBalance = st.liabilities.filter((l) => beforeFrom(l.debt_date))
        .reduce((s, l) => s + Number(l.original_amount), 0)
        - st.payments.filter((p) => beforeFrom(p.payment_date))
          .reduce((s, p) => s + Number(p.amount), 0);
      const activity = [
        ...st.liabilities.filter((l) => inRange(l.debt_date)).map((l) => ({
          date: l.debt_date,
          type: 'التزام',
          description: DEBT_TYPE_AR[l.debt_type] ?? 'التزام',
          debit: Number(l.original_amount),
          credit: 0,
          notes: l.notes || '',
        })),
        ...st.payments.filter((p) => inRange(p.payment_date)).map((p) => ({
          date: p.payment_date,
          type: 'سداد',
          description: p.payment_method === 'cash' ? 'دفعة نقدية' : 'دفعة بنكية',
          debit: 0,
          credit: Number(p.amount),
          notes: p.notes || '',
        })),
      ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      let balance = openingBalance;
      const rows = activity.map((row) => {
        balance += row.debit - row.credit;
        return { ...row, balance };
      });
      const periodDebit = sum(rows, 'debit');
      const periodCredit = sum(rows, 'credit');
      const closingBalance = openingBalance + periodDebit - periodCredit;
      const r = report(`كشف حساب دائن - ${creditorName}`,
        [COL.date, COL.type, COL.description, { key: 'debit', label: 'مدين (التزام)' },
          { key: 'credit', label: 'دائن (سداد)' }, { key: 'balance', label: 'الرصيد المتبقي' }, COL.notes],
        rows,
        { opening_balance: openingBalance, period_debit: periodDebit, period_credit: periodCredit, closing_balance: closingBalance },
        'يُحتسب الرصيد الافتتاحي من الحركات السابقة للفترة، ثم تُعرض الالتزامات ودفعات السداد ضمن الفترة المحددة مع الرصيد المتحرك. يمكن طباعته أو تصديره إلى ملف جداول البيانات.');
      r.meta = { creditor_name: creditorName, creditors };
      return r;
    }
    case 'cash_flow': {
      const rows = db.prepare(`SELECT entry_date AS date, reference_type AS type, description,
        CASE WHEN direction = 'in' THEN amount ELSE 0 END AS cash_in,
        CASE WHEN direction = 'out' THEN amount ELSE 0 END AS cash_out
        FROM cash_movements WHERE 1=1 ${cashRange.sql} ORDER BY entry_date, entry_id`).all(...cashRange.params);
      let running = getCashBalance(db, range.from ? priorDay(range.from) : null);
      const withBalance = rows.map((row) => {
        running += Number(row.cash_in) - Number(row.cash_out);
        return { ...row, balance: running };
      });
      return report('تقرير تدفق النقدية',
        [COL.date, COL.type, COL.description, { key: 'cash_in', label: 'وارد' },
          { key: 'cash_out', label: 'صادر' }, { key: 'balance', label: 'الرصيد' }],
        withBalance,
        { cash_in: sum(withBalance, 'cash_in'), cash_out: sum(withBalance, 'cash_out') });
    }
    case 'cash_reconciliation': {
      const rows = db.prepare(`SELECT session_date AS date, opening_balance, cash_receipts, cash_payments,
        withdrawals, expected_closing_balance AS expected, actual_closing_balance AS actual,
        actual_counted_balance AS counted_actual, derived_balance,
        CASE closing_method WHEN 'derived' THEN 'إغلاق تقديري' WHEN 'combined' THEN 'إغلاق مجمّع' ELSE 'إغلاق فعلي' END AS closing_method,
        CASE closing_status WHEN 'derived_unverified' THEN 'تقديري غير موثّق بالعدّ' ELSE 'مغلق' END AS closing_status,
        difference, difference_note AS notes FROM cash_sessions WHERE 1=1 ${sessionRange.sql}
        ORDER BY session_date`).all(...sessionRange.params);
      return report('تقرير التسوية النقدية',
        [COL.date, { key: 'opening_balance', label: 'رصيد بداية اليوم' }, { key: 'cash_receipts', label: 'إجمالي المقبوضات النقدية' },
          { key: 'cash_payments', label: 'إجمالي المدفوعات النقدية' }, { key: 'withdrawals', label: 'السحوبات' },
          { key: 'expected', label: 'الرصيد المتوقع' }, { key: 'counted_actual', label: 'النقد الفعلي المعدود' },
          { key: 'derived_balance', label: 'المبلغ التقديري' },
          { key: 'difference', label: 'الفرق النقدي' },
          { key: 'closing_method', label: 'طريقة الإغلاق' }, { key: 'closing_status', label: 'حالة الإغلاق' }, COL.notes],
        rows, { difference: sum(rows, 'difference') });
    }
    case 'profit_and_loss': {
      // Period-bounded result for the selected range/fiscal year. Excluding
      // year_end_close keeps a closed year's original revenue/expenses visible
      // instead of zeroing them after the transfer to retained earnings.
      const tb = getPeriodTrialBalance(db, range.from, range.to, { excludeYearEndClose: true });
      const revenue = tb.filter((a) => a.type === 'revenue').map((a) => ({
        code: a.code, description: a.name_ar, amount: -a.balance,
      }));
      const expenseRows = tb.filter((a) => a.type === 'expense').map((a) => ({
        code: a.code, description: a.name_ar, amount: a.balance,
      })).filter((a) => a.amount !== 0);
      const cogs = Number(tb.find((a) => a.code === CODE.COGS)?.balance ?? 0);
      const operatingExpenses = expenseRows.filter((e) => e.code !== CODE.COGS);
      // Gross profit uses ONLY sales revenue (401) minus COGS (501).
      // Non-repayable support/other income (402) is shown separately below
      // gross profit and added only in the net result (matching annual P&L).
      const salesRevenueRow = revenue.find((r) => r.code === CODE.SALES_REVENUE);
      const salesRevenue = Number(salesRevenueRow?.amount ?? 0);
      const otherIncomeRows = revenue.filter((r) => r.code !== CODE.SALES_REVENUE && r.amount !== 0);
      const otherIncome = sum(otherIncomeRows, 'amount');
      const totalRevenue = salesRevenue + otherIncome;
      const operatingExpensesTotal = sum(operatingExpenses, 'amount');
      const totalExpenses = cogs + operatingExpensesTotal;
      const grossProfit = salesRevenue - cogs;
      const operatingResult = grossProfit - operatingExpensesTotal;
      const net = operatingResult + otherIncome;
      const rows = [
        {
          section: 'إيرادات المبيعات',
          code: CODE.SALES_REVENUE,
          description: salesRevenueRow?.description ?? 'إيرادات المبيعات',
          amount: salesRevenue,
        },
        ...(cogs !== 0 ? [{ section: 'تكلفة البضاعة المباعة', code: CODE.COGS, description: 'تكلفة البضاعة المباعة', amount: cogs }] : []),
        { section: 'مجمل الربح', code: '', description: 'مجمل الربح (إيرادات المبيعات 401 − تكلفة البضاعة المباعة 501)', amount: grossProfit },
        ...otherIncomeRows.map((r) => ({ section: 'إيرادات أخرى (لا تدخل في مجمل الربح)', ...r })),
        ...operatingExpenses.map((e) => ({ section: 'مصروفات تشغيلية', ...e })),
        { section: 'النتيجة التشغيلية', code: '', description: 'النتيجة التشغيلية (مجمل الربح − المصروفات التشغيلية)', amount: operatingResult },
        { section: 'النتيجة', code: '', description: 'صافي الربح / (الخسارة) (النتيجة التشغيلية + الإيرادات الأخرى)', amount: net },
      ];
      const cogsNote = (cogs === 0
        ? 'تنبيه: لا توجد قيود على حساب تكلفة البضاعة المباعة (501) حتى تاريخ التقرير. سجّل استهلاك المخزون من صفحة المشتريات ليُخصم من المخزون ويظهر في مجمل الربح. يُعرض الهالك والفاقد (العجين التالف والخبز الرديء) في حساب مستقل (514) ضمن المصروفات التشغيلية.'
        : 'تُحتسب تكلفة البضاعة المباعة من القيود المسجلة على حساب 501 حتى تاريخ التقرير، ويُخصم الاستهلاك من رصيد المخزون. يُعرض الهالك والفاقد في حساب مستقل (514) ضمن المصروفات التشغيلية.')
        + ' يُعرض الدعم والإيرادات الأخرى (402) بشكل منفصل أسفل مجمل الربح ولا يدخل في مجمل الربح.';
      return report('قائمة الدخل والأرباح والخسائر',
        [{ key: 'section', label: 'البند' }, { key: 'code', label: 'رقم الحساب' }, COL.description, COL.amount],
        rows,
        {
          revenue: totalRevenue,
          sales_revenue: salesRevenue,
          cogs,
          gross_profit: grossProfit,
          other_income: otherIncome,
          operating_expenses: operatingExpensesTotal,
          operating_result: operatingResult,
          expenses: totalExpenses,
          net,
        },
        cogsNote);
    }
    case 'financial_position': {
      const tb = getTrialBalance(db, range.to);
      const rows = tb.filter((a) => a.balance !== 0 && ['asset', 'liability', 'equity'].includes(a.type))
        .map((a) => ({
          section: a.type === 'asset' ? 'أصول' : a.type === 'liability' ? 'خصوم' : 'حقوق ملكية',
          code: a.code, description: a.name_ar,
          debit: a.balance > 0 ? a.balance : 0,
          credit: a.balance < 0 ? -a.balance : 0,
        }));
      const totalAssets = tb.filter((a) => a.type === 'asset').reduce((s, a) => s + a.balance, 0);
      const totalLiabilities = tb.filter((a) => a.type === 'liability').reduce((s, a) => s - a.balance, 0);
      const totalEquity = tb.filter((a) => a.type === 'equity').reduce((s, a) => s - a.balance, 0);
      const netIncome = tb.filter((a) => a.type === 'revenue').reduce((s, a) => s - a.balance, 0)
        - tb.filter((a) => a.type === 'expense').reduce((s, a) => s + a.balance, 0);
      return report('المركز المالي',
        [{ key: 'section', label: 'التصنيف' }, { key: 'code', label: 'رقم الحساب' }, COL.description,
          { key: 'debit', label: 'مدين' }, { key: 'credit', label: 'دائن' }],
        rows,
        {
          assets: totalAssets,
          liabilities: totalLiabilities,
          equity: totalEquity,
          cogs: Number(tb.find((a) => a.code === CODE.COGS)?.balance ?? 0),
          net_income: netIncome,
          equation_balanced: totalAssets === totalLiabilities + totalEquity + netIncome,
          cash: getCashBalance(db, range.to),
        },
        'تُعرض الأرصدة حسب القيود النشطة حتى تاريخ التقرير، ويُتحقق من معادلة: الأصول = الخصوم + حقوق الملكية + صافي النتيجة.');
    }
    case 'inventory_purchases': {
      const rows = db.prepare(`SELECT name AS party, quantity, average_cost, total_value
        FROM inventory_items ORDER BY name`).all().map((r) => ({
        party: r.name, quantity: Number(r.quantity), average_cost: Number(r.average_cost), amount: Number(r.total_value),
      }));
      const byItem = db.prepare(`SELECT pi.item_name AS party, SUM(pi.quantity) AS quantity,
        SUM(pi.line_total) AS amount FROM purchase_items pi
        JOIN purchases p ON p.id = pi.purchase_id
        WHERE p.is_voided = 0 ${purchaseRange.sql}
        GROUP BY pi.item_name ORDER BY amount DESC`).all(...purchaseRange.params);
      const cogs = db.prepare(`SELECT COALESCE(SUM(total_cost),0) AS amount FROM inventory_movements
        WHERE movement_type IN ('consumption','adjustment') ${dateRangeFilter('movement_date', range).sql}`).get(...dateRangeFilter('movement_date', range).params).amount;
      const wastage = db.prepare(`SELECT COALESCE(SUM(total_cost),0) AS amount FROM inventory_movements
        WHERE movement_type = 'wastage' ${dateRangeFilter('movement_date', range).sql}`).get(...dateRangeFilter('movement_date', range).params).amount;
      return report('تقرير المخزون والمشتريات',
        [COL.party, { key: 'quantity', label: 'الكمية' }, { key: 'average_cost', label: 'متوسط التكلفة' }, COL.amount],
        rows, { amount: sum(rows, 'amount'), cogs: Number(cogs), wastage: Number(wastage), purchased_during_period: byItem },
        'يعرض المخزون القائم بتكلفة الشراء المتوسطة. يتم خصم الاستهلاك/تكلفة المبيعات عند تسجيله، ويُخصم الهالك والفاقد (514) عند تسجيله من صفحة الهالك.');
    }
    case 'wastage': {
      const rows = db.prepare(`SELECT w.waste_date AS date, w.category AS category_key,
        l.item_name AS party, l.quantity, l.unit_name AS unit,
        l.total_cost AS amount, ROUND(l.quantity * l.estimated_unit_cost) AS estimated_amount,
        w.notes
        FROM wastage_entry_lines l JOIN wastage_entries w ON w.id = l.wastage_entry_id
        WHERE w.is_voided = 0 ${wastageRange.sql}
        ORDER BY w.waste_date DESC, w.id DESC, l.id`).all(...wastageRange.params)
        .map((r) => ({ ...r, type: WASTAGE_CATEGORY_AR[r.category_key] ?? r.category_key, quantity: Number(r.quantity) }));
      const entryCount = db.prepare(`SELECT COUNT(*) AS count FROM wastage_entries
        WHERE is_voided = 0 ${dateRangeFilter('waste_date', range).sql}`).get(...dateRangeFilter('waste_date', range).params).count;
      return report('تقرير الهالك والفاقد',
        [COL.date, COL.type, COL.party, { key: 'quantity', label: 'الكمية' }, { key: 'unit', label: 'الوحدة' },
          COL.amount, { key: 'estimated_amount', label: 'قيمة تقديرية (غير مُقيّدة)' }, COL.notes],
        rows,
        { amount: sum(rows, 'amount'), estimated_amount: sum(rows, 'estimated_amount'), count: Number(entryCount) },
        'المبلغ هو التكلفة المُقيّدة في حساب مصروف الهالك والفاقد (514) مقابل المخزون لأصناف المخزون (مثل العجين والدقيق). القيمة التقديرية تخص منتجات جاهزة غير مخزّنة (مثل الخبز الرديء) وتُعرض للمتابعة فقط دون قيد محاسبي، لأن تكلفتها احتُسبت عند استهلاك العجين.');
    }
    default:
      throw errors.unknownReport();
  }
}

export function generateAllReports(db, options = {}) {
  return REPORT_LIST.map((r) => ({ key: r.key, ...generateReport(db, r.key, options) }));
}

function priorDay(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Spreadsheet formula injection guard: only string cells that start with a
// formula/command trigger character are prefixed with an apostrophe. Numeric
// values (including negative numbers such as -250) are never altered.
const CSV_FORMULA_START = /^[=+\-@\t\r]/;

function csvCellText(value) {
  if (typeof value === 'string') {
    return CSV_FORMULA_START.test(value) ? `'${value}` : value;
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Exports a report to UTF-8 CSV with BOM so Arabic text opens correctly in Excel. */
export function reportToCsv(reportData) {
  const escape = (v) => {
    if (v === null || v === undefined) return '';
    const str = csvCellText(v);
    return `"${str.replace(/"/g, '""')}"`;
  };
  const header = [reportData.title_ar, `الفترة: ${reportData.period?.from ?? ''} إلى ${reportData.period?.to ?? ''}`];
  const lines = [header.map(escape).join(',')];
  lines.push(reportData.columns.map((c) => escape(c.label)).join(','));
  for (const row of reportData.rows) {
    lines.push(reportData.columns.map((c) => escape(row[c.key])).join(','));
  }
  if (reportData.notes_ar) {
    lines.push('');
    lines.push(escape(`ملاحظة: ${reportData.notes_ar}`));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function normalizeReportText(value) {
  return normalizeText(value);
}
