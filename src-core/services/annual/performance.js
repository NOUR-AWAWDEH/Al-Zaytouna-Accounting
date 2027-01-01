import { getCashBalance } from '../../accounting/journal.js';
import { CODE, EXPENSE_CATEGORY_AR, WASTAGE_CATEGORY_AR } from '../../db/accounts.js';
import { calculateProfitAndLoss } from './profit-and-loss.js';
import { buildAnnualReport, kpi, monthEnd, monthsInRange, section, sum } from './context.js';

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

/* ------------------------------------------------------------------ Sales */

export function generateAnnualSalesAnalysis(db, ctx) {
  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const sales = db.prepare(`SELECT sale_date, amount, payment_method, product_name
    FROM sales
    WHERE is_voided = 0 AND sale_date >= ? AND sale_date <= ?
    ORDER BY sale_date, id`).all(ctx.year_start, ctx.year_end);

  const cashSales = sales.filter((s) => s.payment_method === 'cash');
  const creditSales = sales.filter((s) => s.payment_method === 'credit');
  const totalSales = sum(sales, 'amount');
  const cashTotal = sum(cashSales, 'amount');
  const creditTotal = sum(creditSales, 'amount');
  const difference = totalSales - pnl.sales_revenue;

  const monthlyMap = new Map();
  const productMap = new Map();
  for (const sale of sales) {
    const month = String(sale.sale_date).slice(0, 7);
    if (!monthlyMap.has(month)) {
      monthlyMap.set(month, { date: month, count: 0, cash: 0, credit: 0, amount: 0 });
    }
    const m = monthlyMap.get(month);
    m.count += 1;
    m.amount += Number(sale.amount);
    if (sale.payment_method === 'cash') m.cash += Number(sale.amount);
    else m.credit += Number(sale.amount);

    const product = (sale.product_name || '').trim() || 'بدون اسم';
    if (!productMap.has(product)) {
      productMap.set(product, { product_name: product, count: 0, cash: 0, credit: 0, amount: 0 });
    }
    const p = productMap.get(product);
    p.count += 1;
    p.amount += Number(sale.amount);
    if (sale.payment_method === 'cash') p.cash += Number(sale.amount);
    else p.credit += Number(sale.amount);
  }
  const monthlyRows = [...monthlyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const productRows = [...productMap.values()].sort((a, b) => b.amount - a.amount || a.product_name.localeCompare(b.product_name));

  const summaryRows = [
    { description: 'المبيعات النقدية', count: cashSales.length, amount: cashTotal },
    { description: 'المبيعات الآجلة', count: creditSales.length, amount: creditTotal },
    { description: 'إجمالي المبيعات', count: sales.length, amount: totalSales },
  ];

  const warnings = [
    'لا يتضمن النظام كميات مبيعة أو بيانات عملاء لهذا التقرير؛ التحليل مبني على المبيعات المسجلة فقط.',
    'المبيعات الآجلة سجلات مبيعات وليست أرصدة ذمم مؤكدة على العملاء؛ لا يوجد تتبع للعملاء أو التحصيلات.',
  ];
  if (difference !== 0) {
    warnings.push('تحذير: إجمالي سجلات المبيعات لا يطابق رصيد حساب إيرادات المبيعات (401) لنفس الفترة.');
  }
  if (!pnl.cogs_recorded) {
    warnings.push('تنبيه: لا توجد قيود على تكلفة البضاعة المباعة (501) خلال السنة؛ تحليل المبيعات لا يعرض ربحية المبيعات.');
  }

  return buildAnnualReport(ctx, 'annual_sales_analysis', 'تحليل المبيعات السنوي', {
    sections: [
      section(
        'sales_summary',
        'ملخص المبيعات السنوي',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'count', label: 'عدد العمليات', kind: 'number' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        summaryRows,
        { totals: { count: sales.length, amount: totalSales } },
      ),
      section(
        'sales_monthly',
        'التحليل الشهري للمبيعات',
        [
          { key: 'date', label: 'الشهر', kind: 'date' },
          { key: 'count', label: 'عدد العمليات', kind: 'number' },
          { key: 'cash', label: 'نقدي', kind: 'money' },
          { key: 'credit', label: 'بالآجل', kind: 'money' },
          { key: 'amount', label: 'الإجمالي', kind: 'money' },
        ],
        monthlyRows,
        {
          totals: { count: sales.length, cash: cashTotal, credit: creditTotal, amount: totalSales },
          chart: { type: 'bar', labelKey: 'date', valueKey: 'amount' },
        },
      ),
      section(
        'sales_by_payment_method',
        'توزيع المبيعات حسب طريقة الدفع',
        [
          { key: 'description', label: 'طريقة الدفع', kind: 'text' },
          { key: 'count', label: 'عدد العمليات', kind: 'number' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        summaryRows.slice(0, 2),
        { totals: { count: sales.length, amount: totalSales } },
      ),
      section(
        'sales_by_product',
        'تحليل المبيعات حسب المنتج (بدون كميات)',
        [
          { key: 'product_name', label: 'المنتج', kind: 'text' },
          { key: 'count', label: 'عدد العمليات', kind: 'number' },
          { key: 'cash', label: 'نقدي', kind: 'money' },
          { key: 'credit', label: 'بالآجل', kind: 'money' },
          { key: 'amount', label: 'الإجمالي', kind: 'money' },
        ],
        productRows,
        {
          totals: { count: sales.length, cash: cashTotal, credit: creditTotal, amount: totalSales },
          notes_ar: 'المنتج حقل وصفي اختياري ولا يمثل كميات مبيعة؛ المبيعات الآجلة ليست ذمماً مؤكدة على عملاء محددين.',
        },
      ),
      section(
        'sales_ledger_reconciliation',
        'مطابقة سجلات المبيعات مع الحساب 401',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'إجمالي سجلات المبيعات النشطة خلال الفترة', amount: totalSales },
          { description: 'إيرادات المبيعات (401) من الأستاذ (باستثناء قيد الإقفال)', amount: pnl.sales_revenue },
          { description: 'الفرق', amount: difference },
        ],
        {
          totals: { ledger_401: pnl.sales_revenue, difference },
          notes_ar: 'المطابقة بين سجلات المبيعات وحساب إيرادات المبيعات 401؛ 402 غير مشمول.',
        },
      ),
    ],
    kpis: [
      kpi('amount', 'إجمالي المبيعات المسجلة', totalSales),
      kpi('cash', 'المبيعات النقدية', cashTotal),
      kpi('credit', 'المبيعات الآجلة', creditTotal),
      kpi('count', 'عدد عمليات البيع', sales.length, 'number'),
      kpi('ledger_401', 'إيرادات المبيعات (401)', pnl.sales_revenue),
      kpi('difference', 'فرق المطابقة', difference),
    ],
    totals: {
      amount: totalSales,
      cash: cashTotal,
      credit: creditTotal,
      count: sales.length,
      ledger_401: pnl.sales_revenue,
      difference,
    },
    notes_ar: 'تحليل المبيعات السنوي: شهري وحسب طريقة الدفع والمنتج مع مطابقة الحساب 401. لا يتضمن كميات مبيعة ولا بيانات عملاء ولا ادعاء أرصدة ذمم مؤكدة.',
    warnings,
  });
}

/* --------------------------------------------------------------- Expenses */

export function generateAnnualExpenseAnalysis(db, ctx) {
  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const ledgerRows = pnl.operating_expense_rows.map((row) => ({
    code: row.code,
    description: row.description,
    amount: row.amount,
  }));

  const categories = db.prepare(`SELECT category,
      COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0) AS cash,
      COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN amount ELSE 0 END), 0) AS credit,
      COALESCE(SUM(amount), 0) AS amount
    FROM expenses
    WHERE is_voided = 0 AND expense_date >= ? AND expense_date <= ?
    GROUP BY category
    ORDER BY amount DESC`).all(ctx.year_start, ctx.year_end).map((row) => ({
    category: row.category,
    category_ar: EXPENSE_CATEGORY_AR[row.category] ?? row.category,
    count: Number(row.count),
    cash: Number(row.cash),
    credit: Number(row.credit),
    amount: Number(row.amount),
  }));
  const expensesRecordsTotal = sum(categories, 'amount');

  const monthlyRows = db.prepare(`SELECT substr(je.entry_date, 1, 7) AS date,
      COALESCE(SUM(jl.debit - jl.credit), 0) AS amount
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    JOIN accounts a ON a.code = jl.account_code
    WHERE je.is_voided = 0 AND je.reference_type <> 'year_end_close'
      AND a.type = 'expense' AND jl.account_code <> '501'
      AND je.entry_date >= ? AND je.entry_date <= ?
    GROUP BY substr(je.entry_date, 1, 7)
    ORDER BY date`).all(ctx.year_start, ctx.year_end).map((row) => ({
    date: row.date,
    amount: Number(row.amount),
  }));

  const wastageTotal = Number(db.prepare(`SELECT COALESCE(SUM(total_cost), 0) AS total
    FROM wastage_entries WHERE is_voided = 0 AND waste_date >= ? AND waste_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const cashShortage = Number(db.prepare(`SELECT COALESCE(SUM(CASE WHEN difference > 0 THEN difference ELSE 0 END), 0) AS total
    FROM cash_sessions WHERE session_date >= ? AND session_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const sourcesTotal = expensesRecordsTotal + wastageTotal + cashShortage;
  const difference = pnl.operating_expenses - sourcesTotal;

  const warnings = [
    'تحليل المصروفات مبني على قيود الحسابات 502–514 باستثناء 501؛ تكلفة البضاعة المباعة (501) منفصلة في قائمة الدخل.',
    'يشمل إجمالي المصروفات التشغيلية الهالك والفاقد (514) وفروق التسوية النقدية (5131) حسب القيود.',
  ];
  if (difference !== 0) {
    warnings.push('تحذير: المصروفات الدفترية لا تطابق سجلات المصروفات والهالك وفروق التسوية النقدية.');
  }

  return buildAnnualReport(ctx, 'annual_expense_analysis', 'تحليل المصروفات السنوي', {
    sections: [
      section(
        'expenses_by_account',
        'المصروفات حسب الحساب الدفتري (502–514 عدا 501)',
        [
          { key: 'code', label: 'رقم الحساب', kind: 'text' },
          { key: 'description', label: 'اسم الحساب', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        ledgerRows,
        {
          totals: { amount: pnl.operating_expenses },
          notes_ar: 'أرصدة دفترية من قيود الفترة باستثناء قيد إقفال السنة؛ لا تشمل 501.',
        },
      ),
      section(
        'expenses_by_category',
        'المصروفات حسب التصنيف (سجلات المصروفات)',
        [
          { key: 'category', label: 'رمز التصنيف', kind: 'text' },
          { key: 'category_ar', label: 'التصنيف', kind: 'text' },
          { key: 'count', label: 'عدد العمليات', kind: 'number' },
          { key: 'cash', label: 'نقدي', kind: 'money' },
          { key: 'credit', label: 'بالآجل', kind: 'money' },
          { key: 'amount', label: 'الإجمالي', kind: 'money' },
        ],
        categories,
        {
          totals: {
            count: sum(categories, 'count'),
            cash: sum(categories, 'cash'),
            credit: sum(categories, 'credit'),
            amount: expensesRecordsTotal,
          },
          notes_ar: 'سجلات المصروفات لا تشمل الهالك (514) ولا فروق التسوية النقدية (5131)؛ يظهران في المصروفات الدفترية وفي المطابقة أدناه.',
        },
      ),
      section(
        'expenses_monthly',
        'المصروفات التشغيلية الدفترية حسب الشهر (502–514 عدا 501)',
        [
          { key: 'date', label: 'الشهر', kind: 'date' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        monthlyRows,
        {
          totals: { amount: sum(monthlyRows, 'amount') },
          chart: { type: 'bar', labelKey: 'date', valueKey: 'amount' },
        },
      ),
      section(
        'expenses_reconciliation',
        'مطابقة المصروفات الدفترية مع المصادر',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'سجلات المصروفات (502–513)', amount: expensesRecordsTotal },
          { description: 'الهالك والفاقد المُقيّد (514)', amount: wastageTotal },
          { description: 'فروق التسوية النقدية العجزية (5131)', amount: cashShortage },
          { description: 'إجمالي المصادر', amount: sourcesTotal },
          { description: 'المصروفات الدفترية (502–514 عدا 501)', amount: pnl.operating_expenses },
          { description: 'الفرق', amount: difference },
        ],
        {
          totals: {
            expenses_records: expensesRecordsTotal,
            wastage_journaled: wastageTotal,
            cash_shortage: cashShortage,
            sources_total: sourcesTotal,
            ledger_expenses: pnl.operating_expenses,
            difference,
          },
        },
      ),
    ],
    kpis: [
      kpi('ledger_expenses', 'المصروفات التشغيلية الدفترية', pnl.operating_expenses),
      kpi('expenses_records', 'سجلات المصروفات', expensesRecordsTotal),
      kpi('wastage_journaled', 'الهالك المُقيّد (514)', wastageTotal),
      kpi('difference', 'فرق المطابقة', difference),
    ],
    totals: {
      ledger_expenses: pnl.operating_expenses,
      expenses_records: expensesRecordsTotal,
      wastage_journaled: wastageTotal,
      cash_shortage: cashShortage,
      sources_total: sourcesTotal,
      difference,
    },
    notes_ar: 'تحليل المصروفات السنوي حسب الحساب والتصنيف والشهر، مع مطابقة المصادر. تكلفة البضاعة المباعة (501) ليست ضمن المصروفات التشغيلية وتُعرض في قائمة الدخل.',
    warnings,
  });
}

/* -------------------------------------------------------------- Purchases */

export function generateAnnualPurchasesAnalysis(db, ctx) {
  const purchases = db.prepare(`SELECT * FROM purchases
    WHERE is_voided = 0 AND purchase_date >= ? AND purchase_date <= ?
    ORDER BY purchase_date, id`).all(ctx.year_start, ctx.year_end);
  const items = db.prepare(`SELECT pi.item_name, pi.quantity, pi.unit_price, pi.line_total,
      p.purchase_date, p.payment_method, p.supplier
    FROM purchase_items pi
    JOIN purchases p ON p.id = pi.purchase_id
    WHERE p.is_voided = 0 AND p.purchase_date >= ? AND p.purchase_date <= ?
    ORDER BY p.purchase_date, pi.id`).all(ctx.year_start, ctx.year_end);

  const totalPurchases = sum(purchases, 'total_amount');
  const monthlyMap = new Map();
  const supplierMap = new Map();
  for (const p of purchases) {
    const month = String(p.purchase_date).slice(0, 7);
    if (!monthlyMap.has(month)) {
      monthlyMap.set(month, { date: month, count: 0, cash: 0, credit: 0, amount: 0 });
    }
    const m = monthlyMap.get(month);
    m.count += 1;
    m.amount += Number(p.total_amount);
    if (p.payment_method === 'cash') m.cash += Number(p.total_amount);
    else m.credit += Number(p.total_amount);

    const supplier = (p.supplier || '').trim() || 'مورد غير محدد';
    if (!supplierMap.has(supplier)) {
      supplierMap.set(supplier, { supplier, count: 0, cash: 0, credit: 0, amount: 0 });
    }
    const s = supplierMap.get(supplier);
    s.count += 1;
    s.amount += Number(p.total_amount);
    if (p.payment_method === 'cash') s.cash += Number(p.total_amount);
    else s.credit += Number(p.total_amount);
  }
  const monthlyRows = [...monthlyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const supplierRows = [...supplierMap.values()].sort((a, b) => b.amount - a.amount || a.supplier.localeCompare(b.supplier));

  const itemMap = new Map();
  for (const line of items) {
    const key = line.item_name;
    if (!itemMap.has(key)) itemMap.set(key, { item_name: key, quantity: 0, amount: 0 });
    const item = itemMap.get(key);
    item.quantity += Number(line.quantity);
    item.amount += Number(line.line_total);
  }
  const itemRows = [...itemMap.values()].map((row) => ({
    ...row,
    average_unit_cost: row.quantity > 0 ? Math.round(row.amount / row.quantity) : 0,
  })).sort((a, b) => b.amount - a.amount || a.item_name.localeCompare(b.item_name));

  const purchaseJournal = Number(db.prepare(`SELECT COALESCE(SUM(jl.debit), 0) AS total
    FROM journal_entry_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND je.reference_type = 'purchase'
      AND je.entry_date >= ? AND je.entry_date <= ? AND jl.account_code = '104'`)
    .get(ctx.year_start, ctx.year_end).total);
  const purchaseMovements = Number(db.prepare(`SELECT COALESCE(SUM(total_cost), 0) AS total
    FROM inventory_movements WHERE movement_type = 'purchase_in'
      AND movement_date >= ? AND movement_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const journalDifference = totalPurchases - purchaseJournal;
  const movementDifference = totalPurchases - purchaseMovements;

  const warnings = [
    'نظام المخزون يعتمد على المشتريات؛ تُسجَّل المشتريات في المخزون (104) عند الشراء دون تتبع إنتاج أو وصفات.',
    'المشتريات الآجلة تنشئ التزامات موردين وتُسدد لاحقاً؛ التقرير يعرض المشتريات وليس أرصدة الموردين.',
  ];
  if (journalDifference !== 0 || movementDifference !== 0) {
    warnings.push('تحذير: سجلات المشتريات لا تطابق قيود المشتريات أو حركات دخول المخزون.');
  }

  return buildAnnualReport(ctx, 'annual_purchases_analysis', 'تحليل المشتريات السنوي', {
    sections: [
      section(
        'purchases_monthly',
        'المشتريات حسب الشهر',
        [
          { key: 'date', label: 'الشهر', kind: 'date' },
          { key: 'count', label: 'عدد الفواتير', kind: 'number' },
          { key: 'cash', label: 'نقدي', kind: 'money' },
          { key: 'credit', label: 'بالآجل', kind: 'money' },
          { key: 'amount', label: 'الإجمالي', kind: 'money' },
        ],
        monthlyRows,
        {
          totals: {
            count: purchases.length,
            cash: sum(monthlyRows, 'cash'),
            credit: sum(monthlyRows, 'credit'),
            amount: totalPurchases,
          },
          chart: { type: 'bar', labelKey: 'date', valueKey: 'amount' },
        },
      ),
      section(
        'purchases_by_supplier',
        'المشتريات حسب المورد',
        [
          { key: 'supplier', label: 'المورد', kind: 'text' },
          { key: 'count', label: 'عدد الفواتير', kind: 'number' },
          { key: 'cash', label: 'نقدي', kind: 'money' },
          { key: 'credit', label: 'بالآجل', kind: 'money' },
          { key: 'amount', label: 'الإجمالي', kind: 'money' },
        ],
        supplierRows,
        {
          totals: {
            count: purchases.length,
            cash: sum(supplierRows, 'cash'),
            credit: sum(supplierRows, 'credit'),
            amount: totalPurchases,
          },
        },
      ),
      section(
        'purchases_by_item',
        'المشتريات حسب الصنف والكمية ومتوسط التكلفة',
        [
          { key: 'item_name', label: 'الصنف', kind: 'text' },
          { key: 'quantity', label: 'الكمية', kind: 'number' },
          { key: 'average_unit_cost', label: 'متوسط تكلفة الوحدة', kind: 'money' },
          { key: 'amount', label: 'الإجمالي', kind: 'money' },
        ],
        itemRows,
        {
          totals: { quantity: sum(itemRows, 'quantity'), amount: totalPurchases },
        },
      ),
      section(
        'purchases_reconciliation',
        'مطابقة مصادر المشتريات',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'سجلات المشتريات النشطة خلال الفترة', amount: totalPurchases },
          { description: 'قيود المشتريات (مدين حساب المخزون 104)', amount: purchaseJournal },
          { description: 'حركات دخول المخزون', amount: purchaseMovements },
          { description: 'فرق سجلات المشتريات مع القيود', amount: journalDifference },
          { description: 'فرق سجلات المشتريات مع حركات المخزون', amount: movementDifference },
        ],
        {
          totals: {
            purchases_total: totalPurchases,
            purchase_journal: purchaseJournal,
            purchase_movements: purchaseMovements,
            journal_difference: journalDifference,
            movement_difference: movementDifference,
          },
        },
      ),
    ],
    kpis: [
      kpi('amount', 'إجمالي المشتريات', totalPurchases),
      kpi('count', 'عدد فواتير المشتريات', purchases.length, 'number'),
      kpi('items_count', 'عدد الأصناف المشتراة', itemRows.length, 'number'),
      kpi('journal_difference', 'فرق القيود', journalDifference),
      kpi('movement_difference', 'فرق حركات المخزون', movementDifference),
    ],
    totals: {
      amount: totalPurchases,
      count: purchases.length,
      items_count: itemRows.length,
      purchase_journal: purchaseJournal,
      purchase_movements: purchaseMovements,
      journal_difference: journalDifference,
      movement_difference: movementDifference,
    },
    notes_ar: 'تحليل المشتريات السنوي حسب الشهر والمورد والصنف والكمية ومتوسط التكلفة مع مطابقة القيود وحركات المخزون.',
    warnings,
  });
}

/* ---------------------------------------------------------------- Wastage */

export function generateAnnualWastageAnalysis(db, ctx) {
  const entries = db.prepare(`SELECT * FROM wastage_entries
    WHERE is_voided = 0 AND waste_date >= ? AND waste_date <= ?
    ORDER BY waste_date, id`).all(ctx.year_start, ctx.year_end);
  const lines = db.prepare(`SELECT l.*, w.waste_date, w.category
    FROM wastage_entry_lines l
    JOIN wastage_entries w ON w.id = l.wastage_entry_id
    WHERE w.is_voided = 0 AND w.waste_date >= ? AND w.waste_date <= ?
    ORDER BY w.waste_date, w.id, l.id`).all(ctx.year_start, ctx.year_end).map((line) => ({
    ...line,
    quantity: Number(line.quantity),
    total_cost: Number(line.total_cost),
    estimated_value: Math.round(Number(line.quantity) * Number(line.estimated_unit_cost)),
  }));

  const byCategoryMap = new Map();
  const byMonthMap = new Map();
  const byItemMap = new Map();
  for (const line of lines) {
    const category = line.category;
    if (!byCategoryMap.has(category)) {
      byCategoryMap.set(category, {
        category,
        category_ar: WASTAGE_CATEGORY_AR[category] ?? category,
        entries_count: new Set(),
        lines_count: 0,
        journaled_cost: 0,
        estimated_value: 0,
      });
    }
    const c = byCategoryMap.get(category);
    c.entries_count.add(line.wastage_entry_id);
    c.lines_count += 1;
    c.journaled_cost += line.total_cost;
    c.estimated_value += line.estimated_value;

    const month = String(line.waste_date).slice(0, 7);
    if (!byMonthMap.has(month)) {
      byMonthMap.set(month, { date: month, lines_count: 0, journaled_cost: 0, estimated_value: 0 });
    }
    const m = byMonthMap.get(month);
    m.lines_count += 1;
    m.journaled_cost += line.total_cost;
    m.estimated_value += line.estimated_value;

    const itemKey = `${line.item_name}|${line.unit_name}`;
    if (!byItemMap.has(itemKey)) {
      byItemMap.set(itemKey, {
        item_name: line.item_name,
        unit_name: line.unit_name || '',
        quantity: 0,
        journaled_cost: 0,
        estimated_value: 0,
      });
    }
    const it = byItemMap.get(itemKey);
    it.quantity += line.quantity;
    it.journaled_cost += line.total_cost;
    it.estimated_value += line.estimated_value;
  }
  const categoryRows = [...byCategoryMap.values()].map((c) => ({
    category: c.category,
    category_ar: c.category_ar,
    entries_count: c.entries_count.size,
    lines_count: c.lines_count,
    journaled_cost: c.journaled_cost,
    estimated_value: c.estimated_value,
  })).sort((a, b) => b.journaled_cost - a.journaled_cost || b.estimated_value - a.estimated_value);
  const monthRows = [...byMonthMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const itemRows = [...byItemMap.values()].sort((a, b) => b.journaled_cost - a.journaled_cost || b.estimated_value - a.estimated_value);

  const journaledTotal = sum(lines, 'total_cost');
  const estimatedTotal = sum(lines, 'estimated_value');
  const ledger514 = Number(calculateProfitAndLoss(db, ctx.year_start, ctx.year_end)
    .operating_expense_rows.find((r) => r.code === CODE.WASTAGE)?.amount ?? 0);
  const movementCost = Number(db.prepare(`SELECT COALESCE(SUM(im.total_cost), 0) AS total
    FROM inventory_movements im JOIN wastage_entries w ON w.id = im.wastage_entry_id
    WHERE w.is_voided = 0 AND im.movement_type = 'wastage'
      AND im.movement_date >= ? AND im.movement_date <= ?`)
    .get(ctx.year_start, ctx.year_end).total);
  const storedTotalCost = entries.reduce((s, e) => s + Number(e.total_cost), 0);
  const difference = storedTotalCost - ledger514;
  const movementDifference = movementCost - ledger514;

  const warnings = [
    'القيمة التقديرية للمنتجات الجاهزة غير المخزّنة للمتابعة فقط ولا تُقيَّد في القيود؛ تكلفتها محسوبة أصلاً عند استهلاك العجين (501).',
    'مصروف الهالك والفاقد (514) منفصل عن تكلفة البضاعة المباعة (501) ولا يُصنَّف كمصروف نقدي.',
  ];
  if (difference !== 0 || journaledTotal !== storedTotalCost) {
    warnings.push('تحذير: الهالك المُقيّد لا يطابق حساب مصروف الهالك (514) أو سطور السجلات.');
  }
  if (movementDifference !== 0) {
    warnings.push('تحذير: حركات المخزون للهالك لا تطابق حساب 514.');
  }

  return buildAnnualReport(ctx, 'annual_wastage_analysis', 'تحليل الهالك والفاقد السنوي', {
    sections: [
      section(
        'wastage_by_category',
        'الهالك والفاقد حسب السبب',
        [
          { key: 'category', label: 'رمز السبب', kind: 'text' },
          { key: 'category_ar', label: 'سبب الهالك', kind: 'text' },
          { key: 'entries_count', label: 'عدد العمليات', kind: 'number' },
          { key: 'lines_count', label: 'عدد السطور', kind: 'number' },
          { key: 'journaled_cost', label: 'التكلفة المُقيّدة (514)', kind: 'money' },
          { key: 'estimated_value', label: 'قيمة تقديرية (غير مُقيّدة)', kind: 'money' },
        ],
        categoryRows,
        {
          totals: {
            entries_count: sum(categoryRows, 'entries_count'),
            lines_count: sum(categoryRows, 'lines_count'),
            journaled_cost: journaledTotal,
            estimated_value: estimatedTotal,
          },
        },
      ),
      section(
        'wastage_monthly',
        'الهالك والفاقد حسب الشهر',
        [
          { key: 'date', label: 'الشهر', kind: 'date' },
          { key: 'lines_count', label: 'عدد السطور', kind: 'number' },
          { key: 'journaled_cost', label: 'التكلفة المُقيّدة (514)', kind: 'money' },
          { key: 'estimated_value', label: 'قيمة تقديرية (غير مُقيّدة)', kind: 'money' },
        ],
        monthRows,
        {
          totals: {
            lines_count: lines.length,
            journaled_cost: journaledTotal,
            estimated_value: estimatedTotal,
          },
        },
      ),
      section(
        'wastage_by_item_unit',
        'الهالك والفاقد حسب الصنف والوحدة',
        [
          { key: 'item_name', label: 'الصنف', kind: 'text' },
          { key: 'unit_name', label: 'الوحدة', kind: 'text' },
          { key: 'quantity', label: 'الكمية', kind: 'number' },
          { key: 'journaled_cost', label: 'التكلفة المُقيّدة (514)', kind: 'money' },
          { key: 'estimated_value', label: 'قيمة تقديرية (غير مُقيّدة)', kind: 'money' },
        ],
        itemRows,
        {
          totals: {
            quantity: sum(itemRows, 'quantity'),
            journaled_cost: journaledTotal,
            estimated_value: estimatedTotal,
          },
        },
      ),
      section(
        'wastage_reconciliation',
        'مطابقة الهالك المُقيّد مع حساب 514 وحركات المخزون',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'إجمالي التكلفة المُقيّدة في سجلات الهالك', amount: storedTotalCost },
          { description: 'إجمالي التكلفة المُقيّدة في سطور الهالك', amount: journaledTotal },
          { description: 'رصيد حساب مصروف الهالك والفاقد (514)', amount: ledger514 },
          { description: 'تكلفة حركات الهالك في المخزون', amount: movementCost },
          { description: 'الفرق (السجلات − حساب 514)', amount: difference },
          { description: 'القيمة التقديرية للمنتجات الجاهزة (غير مُقيّدة)', amount: estimatedTotal },
        ],
        {
          totals: {
            journaled_total: journaledTotal,
            stored_total: storedTotalCost,
            ledger_514: ledger514,
            movements_cost: movementCost,
            difference,
            movement_difference: movementDifference,
            estimated_total: estimatedTotal,
          },
        },
      ),
    ],
    kpis: [
      kpi('journaled_total', 'إجمالي الهالك المُقيّد (514)', journaledTotal),
      kpi('estimated_total', 'القيمة التقديرية (غير مُقيّدة)', estimatedTotal),
      kpi('entries_count', 'عدد عمليات الهالك', entries.length, 'number'),
      kpi('difference', 'فرق المطابقة مع 514', difference),
    ],
    totals: {
      journaled_total: journaledTotal,
      stored_total: storedTotalCost,
      ledger_514: ledger514,
      movements_cost: movementCost,
      difference,
      movement_difference: movementDifference,
      estimated_total: estimatedTotal,
      entries_count: entries.length,
      lines_count: lines.length,
    },
    notes_ar: 'تحليل الهالك والفاقد حسب السبب والصنف والوحدة والشهر؛ التكلفة المُقيّدة تُسجَّل في 514 مقابل المخزون، والقيمة التقديرية للمنتجات الجاهزة تُعرض للمتابعة فقط دون قيد.',
    warnings,
  });
}

/* ------------------------------------------------- Monthly financial trend */

export function generateMonthlyFinancialTrend(db, ctx) {
  const months = monthsInRange(ctx.year_start, ctx.year_end);
  const rows = months.map((ym) => {
    const from = `${ym}-01`;
    const to = monthEnd(ym, ctx.year_end);
    const pnl = calculateProfitAndLoss(db, from, to);
    const salesRecords = Number(db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
      FROM sales WHERE is_voided = 0 AND sale_date >= ? AND sale_date <= ?`).get(from, to).total);
    const purchases = Number(db.prepare(`SELECT COALESCE(SUM(total_amount), 0) AS total
      FROM purchases WHERE is_voided = 0 AND purchase_date >= ? AND purchase_date <= ?`).get(from, to).total);
    const expenses = Number(db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
      FROM expenses WHERE is_voided = 0 AND expense_date >= ? AND expense_date <= ?`).get(from, to).total);
    const wastage = Number(db.prepare(`SELECT COALESCE(SUM(total_cost), 0) AS total
      FROM wastage_entries WHERE is_voided = 0 AND waste_date >= ? AND waste_date <= ?`).get(from, to).total);
    const marginsAvailable = pnl.sales_revenue > 0 && pnl.cogs > 0;
    return {
      date: ym,
      sales_revenue: pnl.sales_revenue,
      other_income: pnl.other_income,
      cogs: pnl.cogs,
      operating_expenses: pnl.operating_expenses,
      gross_profit: pnl.gross_profit,
      net_result: pnl.net_result,
      gross_margin: marginsAvailable ? round2((pnl.gross_profit / pnl.sales_revenue) * 100) : null,
      net_margin: marginsAvailable ? round2((pnl.net_result / pnl.sales_revenue) * 100) : null,
      cash_balance: getCashBalance(db, to),
      memo_sales_records: salesRecords,
      memo_purchases: purchases,
      memo_expenses: expenses,
      memo_wastage: wastage,
    };
  });

  const totals = {
    sales_revenue: sum(rows, 'sales_revenue'),
    other_income: sum(rows, 'other_income'),
    cogs: sum(rows, 'cogs'),
    operating_expenses: sum(rows, 'operating_expenses'),
    gross_profit: sum(rows, 'gross_profit'),
    net_result: sum(rows, 'net_result'),
    memo_sales_records: sum(rows, 'memo_sales_records'),
    memo_purchases: sum(rows, 'memo_purchases'),
    memo_expenses: sum(rows, 'memo_expenses'),
    memo_wastage: sum(rows, 'memo_wastage'),
  };
  const yearPnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const warnings = [
    'الاتجاه المالي الشهري مبني على قيود الفترة لكل شهر باستثناء قيد إقفال السنة؛ أعمدة الهوامش تُعرض فقط عند وجود 401 و501 معاً.',
    'تكلفة البضاعة المباعة المسجلة يدوياً (501) قد تكون ناقصة؛ الهوامش إرشادية ومحدودة الدقة.',
    'الأعمدة التشغيلية المرجعية (سجلات المبيعات والمشتريات والمصروفات والهالك) للاستئناس ولا تدخل في مجاميع القيود الدفترية.',
  ];
  if (!yearPnl.cogs_recorded) {
    warnings.push('تنبيه: لا توجد قيود على تكلفة البضاعة المباعة (501) خلال السنة؛ هوامش الربح الشهرية غير معروضة.');
  }

  return buildAnnualReport(ctx, 'monthly_financial_trend', 'الاتجاه المالي الشهري', {
    sections: [
      section(
        'monthly_ledger_trend',
        'الاتجاه المالي الشهري (قيود دفترية)',
        [
          { key: 'date', label: 'الشهر', kind: 'date' },
          { key: 'sales_revenue', label: 'إيرادات المبيعات (401)', kind: 'money' },
          { key: 'other_income', label: 'إيرادات أخرى (402)', kind: 'money' },
          { key: 'cogs', label: 'تكلفة البضاعة المباعة (501)', kind: 'money' },
          { key: 'operating_expenses', label: 'المصروفات التشغيلية', kind: 'money' },
          { key: 'gross_profit', label: 'مجمل الربح', kind: 'money' },
          { key: 'net_result', label: 'صافي النتيجة', kind: 'money' },
          { key: 'gross_margin', label: 'هامش مجمل الربح %', kind: 'percent' },
          { key: 'net_margin', label: 'هامش صافي الربح %', kind: 'percent' },
          { key: 'cash_balance', label: 'رصيد النقدية الدفتري آخر الشهر', kind: 'money' },
        ],
        rows,
        {
          totals,
          chart: { type: 'bar', labelKey: 'date', valueKey: 'net_result' },
          notes_ar: 'مجاميع الإيرادات والمصروفات الشهرية من القيود الدفترية؛ رصيد النقدية تراكمي آخر كل شهر وليس مجموعاً.',
        },
      ),
      section(
        'monthly_memo_operations',
        'بيانات تشغيلية مرجعية شهرية (لا تدخل في القيود)',
        [
          { key: 'date', label: 'الشهر', kind: 'date' },
          { key: 'memo_sales_records', label: 'سجلات المبيعات', kind: 'money' },
          { key: 'memo_purchases', label: 'المشتريات', kind: 'money' },
          { key: 'memo_expenses', label: 'سجلات المصروفات', kind: 'money' },
          { key: 'memo_wastage', label: 'الهالك المُقيّد (514)', kind: 'money' },
        ],
        rows.map((r) => ({
          date: r.date,
          memo_sales_records: r.memo_sales_records,
          memo_purchases: r.memo_purchases,
          memo_expenses: r.memo_expenses,
          memo_wastage: r.memo_wastage,
        })),
        {
          totals: {
            memo_sales_records: totals.memo_sales_records,
            memo_purchases: totals.memo_purchases,
            memo_expenses: totals.memo_expenses,
            memo_wastage: totals.memo_wastage,
          },
          notes_ar: 'قيم مرجعية من جداول العمليات للمقارنة؛ قد تختلف عن القيود الدفترية (مثلاً الهالك التقديري غير المُقيّد).',
        },
      ),
    ],
    kpis: [
      kpi('sales_revenue', 'إيرادات المبيعات (401)', yearPnl.sales_revenue),
      kpi('cogs', 'تكلفة البضاعة المباعة (501)', yearPnl.cogs),
      kpi('operating_expenses', 'المصروفات التشغيلية', yearPnl.operating_expenses),
      kpi('net_result', 'صافي النتيجة', yearPnl.net_result),
      kpi('closing_cash', 'رصيد النقدية الختامي', getCashBalance(db, ctx.year_end)),
    ],
    totals: { ...totals, closing_cash: getCashBalance(db, ctx.year_end) },
    notes_ar: 'الاتجاه المالي الشهري: الإيرادات وتكلفة البضاعة المباعة والمصروفات وصافي النتيجة والهوامش ورصيد النقدية لكل شهر، مع بيانات تشغيلية مرجعية منفصلة.',
    warnings,
  });
}
