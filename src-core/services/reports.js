
import { getCashBalance, getTrialBalance } from '../accounting/journal.js';
import { dateRangeFilter, normalizeText } from './helpers.js';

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
      throw new Error('INVALID_DATE_PRESET');
  }
}

export const REPORT_LIST = Object.freeze([
  { key: 'daily_sales', title_ar: 'تقرير المبيعات اليومي' },
  { key: 'monthly_sales', title_ar: 'تقرير المبيعات الشهري' },
  { key: 'purchases', title_ar: 'تقرير المشتريات' },
  { key: 'expenses', title_ar: 'تقرير المصروفات' },
  { key: 'owner_withdrawals', title_ar: 'تقرير سحوبات المالك' },
  { key: 'family_withdrawals', title_ar: 'تقرير سحوبات العائلة' },
  { key: 'funding', title_ar: 'تقرير التمويل والدعم' },
  { key: 'liabilities', title_ar: 'تقرير الالتزامات والديون' },
  { key: 'cash_flow', title_ar: 'تقرير تدفق النقدية' },
  { key: 'cash_reconciliation', title_ar: 'تقرير التسوية النقدية' },
  { key: 'profit_and_loss', title_ar: 'قائمة الدخل والأرباح والخسائر' },
  { key: 'financial_position', title_ar: 'المركز المالي' },
  { key: 'inventory_purchases', title_ar: 'تقرير المخزون والمشتريات' },
]);

const sum = (rows, key) => rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0);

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
  const range = options.range ?? resolveDateRange(options);
  const report = (...args) => ({ ...buildReport(...args), period: range, key });
  const salesRange = dateRangeFilter('sale_date', range);
  const purchaseRange = dateRangeFilter('purchase_date', range);
  const expenseRange = dateRangeFilter('expense_date', range);
  const fundingRange = dateRangeFilter('funding_date', range);
  const withdrawalRange = dateRangeFilter('withdrawal_date', range);
  const debtRange = dateRangeFilter('debt_date', range);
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
    case 'purchases': {
      const rows = db.prepare(`SELECT purchase_date AS date, supplier AS party, total_amount AS amount,
        CASE WHEN payment_method = 'cash' THEN 'نقدي' ELSE 'بالآجل' END AS type, notes
        FROM purchases WHERE is_voided = 0 ${purchaseRange.sql} ORDER BY purchase_date DESC, id DESC`).all(...purchaseRange.params);
      return report('تقرير المشتريات',
        [COL.date, COL.party, COL.type, COL.amount, COL.notes],
        rows, { amount: sum(rows, 'amount') });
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
        difference, difference_note AS notes FROM cash_sessions WHERE 1=1 ${sessionRange.sql}
        ORDER BY session_date`).all(...sessionRange.params);
      return report('تقرير التسوية النقدية',
        [COL.date, { key: 'opening_balance', label: 'الرصيد الافتتاحي' }, { key: 'cash_receipts', label: 'الوارد' },
          { key: 'cash_payments', label: 'المدفوعات' }, { key: 'withdrawals', label: 'السحوبات' },
          { key: 'expected', label: 'المتوقع' }, { key: 'actual', label: 'الفعلي' },
          { key: 'difference', label: 'الفرق' }, COL.notes],
        rows, { difference: sum(rows, 'difference') });
    }
    case 'profit_and_loss': {
      const tb = getTrialBalance(db, range.to);
      const revenue = tb.filter((a) => a.type === 'revenue').map((a) => ({
        code: a.code, description: a.name_ar, amount: -a.balance,
      }));
      const expenses = tb.filter((a) => a.type === 'expense').map((a) => ({
        code: a.code, description: a.name_ar, amount: a.balance,
      })).filter((a) => a.amount !== 0);
      const totalRevenue = sum(revenue, 'amount');
      const totalExpenses = sum(expenses, 'amount');
      const rows = [
        ...revenue.map((r) => ({ section: 'إيرادات', ...r })),
        ...expenses.map((e) => ({ section: 'مصروفات', ...e })),
        { section: 'النتيجة', code: '', description: 'صافي الربح / (الخسارة) قبل تكلفة البضاعة المباعة', amount: totalRevenue - totalExpenses },
      ];
      return report('قائمة الدخل والأرباح والخسائر',
        [{ key: 'section', label: 'البند' }, { key: 'code', label: 'رقم الحساب' }, COL.description, COL.amount],
        rows, { revenue: totalRevenue, expenses: totalExpenses, net: totalRevenue - totalExpenses },
        'تنبيه محاسبي: الإصدار الأول يعتمد المشتريات للمخزون دون تتبع الاستهلاك والإنتاج، لذا تكلفة البضاعة المباعة (501) لا تُحتسب تلقائياً؛ قد لا تعكس النتيجة ربحاً حقيقياً حتى إدخال تكلفة المبيعات أو تتبع الاستهلاك.');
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
      return report('تقرير المخزون والمشتريات',
        [COL.party, { key: 'quantity', label: 'الكمية' }, { key: 'average_cost', label: 'متوسط التكلفة' }, COL.amount],
        rows, { amount: sum(rows, 'amount'), purchased_during_period: byItem },
        'الإصدار الأول يتتبع المخزون بناءً على المشتريات فقط دون تتبع استهلاك المواد أو المنتجات المباعة.');
    }
    default:
      throw new Error('UNKNOWN_REPORT');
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

/** Exports a report to UTF-8 CSV with BOM so Arabic text opens correctly in Excel. */
export function reportToCsv(reportData) {
  const escape = (v) => {
    if (v === null || v === undefined) return '';
    const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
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
