import { getTrialBalance } from '../../accounting/journal.js';
import { buildAnnualReport, dayBefore, kpi, section, sum } from './context.js';

const DEBT_TYPE_AR = Object.freeze({
  supplier: 'دين مورد',
  loan: 'قرض',
  repayable_funding: 'تمويل قابل للرد',
  accrued_expense: 'مصروف مستحق',
  other: 'التزام آخر',
});

const PAYMENT_METHOD_AR = Object.freeze({
  cash: 'نقدي',
  bank: 'عبر البنك',
});

function daysBetween(fromDate, toDate) {
  const a = new Date(`${fromDate}T00:00:00Z`).getTime();
  const b = new Date(`${toDate}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

function agingInfo(dueDate, asOfDate) {
  if (!dueDate) return { aging_bucket: 'بدون تاريخ استحقاق', overdue_days: null, missing_due_date: true };
  const days = daysBetween(dueDate, asOfDate);
  if (days <= 0) return { aging_bucket: 'غير مستحق', overdue_days: 0, missing_due_date: false };
  let bucket = 'متأخر أكثر من 90 يوماً';
  if (days <= 30) bucket = 'متأخر 1–30 يوماً';
  else if (days <= 60) bucket = 'متأخر 31–60 يوماً';
  else if (days <= 90) bucket = 'متأخر 61–90 يوماً';
  return { aging_bucket: bucket, overdue_days: days, missing_due_date: false };
}

export function generateAnnualPayables(db, ctx) {
  const liabilities = db.prepare(`SELECT * FROM liabilities
    WHERE is_voided = 0 AND debt_date <= ?
    ORDER BY debt_date, id`).all(ctx.year_end);
  const paymentStmt = db.prepare(`SELECT * FROM liability_payments
    WHERE liability_id = ? AND is_voided = 0 AND payment_date <= ?
    ORDER BY payment_date, id`);

  const allDetails = liabilities.map((liability) => {
    const payments = paymentStmt.all(liability.id, ctx.year_end);
    const paidToDate = payments.reduce((s, p) => s + Number(p.amount), 0);
    const outstanding = Number(liability.original_amount) - paidToDate;
    return {
      liability_id: liability.id,
      creditor_name: liability.creditor_name,
      debt_type: liability.debt_type,
      type_label: DEBT_TYPE_AR[liability.debt_type] ?? liability.debt_type,
      account_code: liability.account_code,
      debt_date: liability.debt_date,
      due_date: liability.due_date || '',
      original_amount: Number(liability.original_amount),
      paid_to_date: paidToDate,
      outstanding,
      ...agingInfo(liability.due_date, ctx.year_end),
      current_remaining_balance: Number(liability.remaining_balance),
      payments,
    };
  });

  const outstandingRows = allDetails.filter((r) => r.outstanding > 0);
  const missingDueDateCount = outstandingRows.filter((r) => r.missing_due_date).length;
  const totalOutstanding = sum(outstandingRows, 'outstanding');

  // Summary by debt type/account (outstanding items only).
  const summaryMap = new Map();
  for (const row of outstandingRows) {
    const key = `${row.debt_type}|${row.account_code}`;
    if (!summaryMap.has(key)) {
      summaryMap.set(key, {
        debt_type: row.debt_type,
        type_label: row.type_label,
        account_code: row.account_code,
        count: 0,
        original_amount: 0,
        paid_to_date: 0,
        outstanding: 0,
      });
    }
    const item = summaryMap.get(key);
    item.count += 1;
    item.original_amount += row.original_amount;
    item.paid_to_date += row.paid_to_date;
    item.outstanding += row.outstanding;
  }
  const summaryRows = [...summaryMap.values()].sort((a, b) => b.outstanding - a.outstanding);

  // Movement by debt type for the fiscal year.
  const movementMap = new Map();
  const ensureMovement = (type) => {
    if (!movementMap.has(type)) {
      movementMap.set(type, {
        debt_type: type,
        type_label: DEBT_TYPE_AR[type] ?? type,
        opening_balance: 0,
        additions: 0,
        payments: 0,
        closing_balance: 0,
      });
    }
    return movementMap.get(type);
  };
  for (const row of allDetails) {
    const item = ensureMovement(row.debt_type);
    const beforeStart = row.payments
      .filter((p) => p.payment_date < ctx.year_start)
      .reduce((s, p) => s + Number(p.amount), 0);
    const inPeriod = row.payments
      .filter((p) => p.payment_date >= ctx.year_start && p.payment_date <= ctx.year_end)
      .reduce((s, p) => s + Number(p.amount), 0);
    if (row.debt_date < ctx.year_start) {
      item.opening_balance += row.original_amount - beforeStart;
    } else {
      item.additions += row.original_amount;
    }
    item.payments += inPeriod;
  }
  for (const item of movementMap.values()) {
    item.closing_balance = item.opening_balance + item.additions - item.payments;
  }
  const movementRows = [...movementMap.values()].sort((a, b) => a.debt_type.localeCompare(b.debt_type));
  const movementClosing = sum(movementRows, 'closing_balance');

  // Dated payments up to year-end.
  const paymentRows = db.prepare(`SELECT lp.id, lp.payment_date AS date, l.creditor_name, l.debt_type,
      lp.amount, lp.payment_method, lp.notes
    FROM liability_payments lp
    JOIN liabilities l ON l.id = lp.liability_id
    WHERE lp.is_voided = 0 AND l.is_voided = 0
      AND lp.payment_date <= ? AND l.debt_date <= ?
    ORDER BY lp.payment_date, lp.id`).all(ctx.year_end, ctx.year_end).map((row) => ({
    date: row.date,
    creditor_name: row.creditor_name,
    type_label: DEBT_TYPE_AR[row.debt_type] ?? row.debt_type,
    amount: Number(row.amount),
    payment_method: PAYMENT_METHOD_AR[row.payment_method] ?? row.payment_method,
    notes: row.notes || '',
  }));
  const paymentsTotal = sum(paymentRows, 'amount');

  const tb = getTrialBalance(db, ctx.year_end);
  const ledgerLiabilities = tb.filter((a) => a.type === 'liability').reduce((s, a) => s - a.balance, 0);
  const ledgerDifference = ledgerLiabilities - totalOutstanding;

  const warnings = [
    'تُحتسب الالتزامات القائمة كما في نهاية السنة من المبلغ الأصلي ناقص الدفعات المؤرخة حتى نهاية السنة فقط، ولا يُستخدم الرصيد المتبقي الحالي إذا وُجدت دفعات بعد نهاية السنة.',
    'الدفعات التي تمت بعد نهاية السنة المالية لا تُخصم من رصيد نهاية السنة.',
  ];
  if (missingDueDateCount > 0) {
    warnings.push('تحذير: توجد التزامات قائمة بلا تاريخ استحقاق؛ تعذر تحديد أعمارها بدقة.');
  }
  if (ledgerDifference !== 0) {
    warnings.push('تحذير: إجمالي الالتزامات القائمة في السجل الفرعي لا يطابق أرصدة حسابات الخصوم الدفترية في نهاية السنة.');
  }

  return buildAnnualReport(ctx, 'annual_payables_debts', 'تقرير الذمم الدائنة والالتزامات', {
    sections: [
      section(
        'payables_summary',
        'ملخص الالتزامات القائمة حسب النوع والحساب',
        [
          { key: 'debt_type', label: 'نوع الالتزام', kind: 'text' },
          { key: 'type_label', label: 'تصنيف الالتزام', kind: 'text' },
          { key: 'account_code', label: 'رقم الحساب', kind: 'text' },
          { key: 'count', label: 'عدد الالتزامات', kind: 'number' },
          { key: 'original_amount', label: 'المبلغ الأصلي', kind: 'money' },
          { key: 'paid_to_date', label: 'المدفوع حتى نهاية السنة', kind: 'money' },
          { key: 'outstanding', label: 'القائم في نهاية السنة', kind: 'money' },
        ],
        summaryRows,
        {
          totals: {
            original_amount: sum(summaryRows, 'original_amount'),
            paid_to_date: sum(summaryRows, 'paid_to_date'),
            outstanding: totalOutstanding,
          },
        },
      ),
      section(
        'payables_detail',
        'تفصيل الالتزامات القائمة وأعمارها',
        [
          { key: 'creditor_name', label: 'الدائن', kind: 'text' },
          { key: 'type_label', label: 'نوع الالتزام', kind: 'text' },
          { key: 'account_code', label: 'رقم الحساب', kind: 'text' },
          { key: 'debt_date', label: 'تاريخ الدين', kind: 'date' },
          { key: 'due_date', label: 'تاريخ الاستحقاق', kind: 'date' },
          { key: 'original_amount', label: 'المبلغ الأصلي', kind: 'money' },
          { key: 'paid_to_date', label: 'المدفوع حتى نهاية السنة', kind: 'money' },
          { key: 'outstanding', label: 'القائم في نهاية السنة', kind: 'money' },
          { key: 'aging_bucket', label: 'فئة العمر / الاستحقاق', kind: 'text' },
          { key: 'overdue_days', label: 'أيام التأخر', kind: 'number' },
        ],
        outstandingRows.map((row) => ({
          creditor_name: row.creditor_name,
          type_label: row.type_label,
          account_code: row.account_code,
          debt_date: row.debt_date,
          due_date: row.due_date || '',
          original_amount: row.original_amount,
          paid_to_date: row.paid_to_date,
          outstanding: row.outstanding,
          aging_bucket: row.aging_bucket,
          overdue_days: row.overdue_days,
        })),
        {
          totals: {
            original_amount: sum(outstandingRows, 'original_amount'),
            paid_to_date: sum(outstandingRows, 'paid_to_date'),
            outstanding: totalOutstanding,
            count: outstandingRows.length,
          },
          notes_ar: 'العمر محسوب مقارنة بتاريخ نهاية السنة وتاريخ الاستحقاق المسجل؛ الالتزامات بلا تاريخ استحقاق تظهر في فئة «بدون تاريخ استحقاق».',
        },
      ),
      section(
        'payables_movement',
        'حركة الالتزامات خلال السنة حسب النوع',
        [
          { key: 'type_label', label: 'نوع الالتزام', kind: 'text' },
          { key: 'opening_balance', label: 'رصيد أول الفترة', kind: 'money' },
          { key: 'additions', label: 'إضافات السنة', kind: 'money' },
          { key: 'payments', label: 'دفعات السنة', kind: 'money' },
          { key: 'closing_balance', label: 'رصيد آخر الفترة', kind: 'money' },
        ],
        movementRows,
        {
          totals: {
            opening_balance: sum(movementRows, 'opening_balance'),
            additions: sum(movementRows, 'additions'),
            payments: sum(movementRows, 'payments'),
            closing_balance: movementClosing,
          },
        },
      ),
      section(
        'payables_payments',
        'سجل الدفعات المؤرخة حتى نهاية السنة',
        [
          { key: 'date', label: 'تاريخ السداد', kind: 'date' },
          { key: 'creditor_name', label: 'الدائن', kind: 'text' },
          { key: 'type_label', label: 'نوع الالتزام', kind: 'text' },
          { key: 'amount', label: 'المبلغ', kind: 'money' },
          { key: 'payment_method', label: 'طريقة السداد', kind: 'text' },
          { key: 'notes', label: 'ملاحظات', kind: 'text' },
        ],
        paymentRows,
        { totals: { amount: paymentsTotal, count: paymentRows.length } },
      ),
      section(
        'payables_ledger_reconciliation',
        'مطابقة الالتزامات مع أرصدة حسابات الخصوم الدفترية',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        [
          { description: 'إجمالي الالتزامات القائمة في السجل الفرعي كما في نهاية السنة', amount: totalOutstanding },
          { description: 'إجمالي أرصدة حسابات الخصوم الدفترية كما في نهاية السنة', amount: ledgerLiabilities },
          { description: 'الفرق', amount: ledgerDifference },
        ],
        {
          totals: {
            subledger_outstanding: totalOutstanding,
            ledger_liabilities: ledgerLiabilities,
            difference: ledgerDifference,
          },
          notes_ar: 'قد يعود الفرق إلى قيود يدوية أو التزامات غير مرتبطة بالسجل الفرعي؛ راجع القيود إن وُجد فرق.',
        },
      ),
    ],
    kpis: [
      kpi('outstanding', 'إجمالي الالتزامات القائمة في نهاية السنة', totalOutstanding),
      kpi('count', 'عدد الالتزامات القائمة', outstandingRows.length, 'number'),
      kpi('missing_due_date_count', 'التزامات بلا تاريخ استحقاق', missingDueDateCount, 'number'),
      kpi('ledger_liabilities', 'أرصدة الخصوم الدفترية', ledgerLiabilities),
      kpi('ledger_difference', 'فرق المطابقة', ledgerDifference),
    ],
    totals: {
      outstanding: totalOutstanding,
      original_amount: sum(outstandingRows, 'original_amount'),
      paid_to_date: sum(outstandingRows, 'paid_to_date'),
      count: outstandingRows.length,
      missing_due_date_count: missingDueDateCount,
      payments_total: paymentsTotal,
      ledger_liabilities: ledgerLiabilities,
      ledger_difference: ledgerDifference,
      movement_closing: movementClosing,
    },
    notes_ar: 'يعرض التقرير الالتزامات القائمة كما في نهاية السنة المالية مع أعمارها والدفعات المؤرخة حتى نهاية السنة ومطابقة السجل الفرعي مع الأستاذ. الالتزامات المرتبطة بالمشتريات والمصروفات بالآجل تظهر ضمن تفصيل الالتزامات.',
    warnings,
  });
}
