import { getPeriodTrialBalance, getTrialBalance } from '../../accounting/journal.js';
import { CODE } from '../../db/accounts.js';
import { calculateFinancialPosition } from './financial-position.js';
import { calculateProfitAndLoss } from './profit-and-loss.js';
import { buildAnnualReport, dayBefore, kpi, section, sum } from './context.js';

const REFERENCE_AR = Object.freeze({
  sale: 'مبيعات',
  purchase: 'مشتريات',
  expense: 'مصروفات',
  funding: 'تمويل ودعم',
  withdrawal: 'سحوبات',
  withdrawal_settlement: 'استرداد سلفة',
  liability: 'التزامات وديون',
  liability_payment: 'سداد التزام',
  cash_session: 'تسوية نقدية',
  cogs_consumption: 'استهلاك المخزون',
  wastage: 'الهالك والفاقد',
  year_end_close: 'إقفال السنة المالية',
});

const TYPE_AR = Object.freeze({
  asset: 'أصول',
  liability: 'خصوم',
  equity: 'حقوق ملكية',
  revenue: 'إيرادات',
  expense: 'مصروفات',
});

export function generateAnnualTrialBalance(db, ctx) {
  const openingDate = dayBefore(ctx.year_start);
  const openingTb = getTrialBalance(db, openingDate);
  const endingTb = getTrialBalance(db, ctx.year_end);
  const periodTb = getPeriodTrialBalance(db, ctx.year_start, ctx.year_end, { excludeYearEndClose: true });

  const closingRows = db.prepare(`SELECT jl.account_code AS code,
      COALESCE(SUM(jl.debit), 0) AS debit,
      COALESCE(SUM(jl.credit), 0) AS credit
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND je.reference_type = 'year_end_close'
      AND je.entry_date >= ? AND je.entry_date <= ?
    GROUP BY jl.account_code`).all(ctx.year_start, ctx.year_end);
  const closingByCode = new Map(closingRows.map((r) => [r.code, r]));

  const periodByCode = new Map(periodTb.map((a) => [a.code, a]));
  const endingByCode = new Map(endingTb.map((a) => [a.code, a]));
  const openingByCode = new Map(openingTb.map((a) => [a.code, a]));

  const rows = endingTb.map((account) => {
    const opening = openingByCode.get(account.code);
    const period = periodByCode.get(account.code);
    const closing = closingByCode.get(account.code);
    const ending = endingByCode.get(account.code);
    const openingBalance = Number(opening?.balance ?? 0);
    const endingBalance = Number(ending?.balance ?? 0);
    const periodDebit = Number(period?.total_debit ?? 0);
    const periodCredit = Number(period?.total_credit ?? 0);
    const closingDebit = Number(closing?.debit ?? 0);
    const closingCredit = Number(closing?.credit ?? 0);
    const hasAny = openingBalance !== 0 || endingBalance !== 0 || periodDebit !== 0
      || periodCredit !== 0 || closingDebit !== 0 || closingCredit !== 0;
    if (!hasAny) return null;
    return {
      code: account.code,
      description: account.name_ar,
      type_label: TYPE_AR[account.type] ?? account.type,
      opening_debit: openingBalance > 0 ? openingBalance : 0,
      opening_credit: openingBalance < 0 ? -openingBalance : 0,
      period_debit: periodDebit,
      period_credit: periodCredit,
      closing_entry_debit: closingDebit,
      closing_entry_credit: closingCredit,
      ending_debit: endingBalance > 0 ? endingBalance : 0,
      ending_credit: endingBalance < 0 ? -endingBalance : 0,
    };
  }).filter(Boolean);

  const totals = {
    opening_debit: sum(rows, 'opening_debit'),
    opening_credit: sum(rows, 'opening_credit'),
    period_debit: sum(rows, 'period_debit'),
    period_credit: sum(rows, 'period_credit'),
    closing_entry_debit: sum(rows, 'closing_entry_debit'),
    closing_entry_credit: sum(rows, 'closing_entry_credit'),
    ending_debit: sum(rows, 'ending_debit'),
    ending_credit: sum(rows, 'ending_credit'),
  };
  const balanced = totals.opening_debit === totals.opening_credit
    && totals.period_debit === totals.period_credit
    && totals.closing_entry_debit === totals.closing_entry_credit
    && totals.ending_debit === totals.ending_credit;
  const warnings = [];
  if (!balanced) warnings.push('تحذير: ميزان المراجعة غير متوازن؛ راجع القيود.');

  return buildAnnualReport(ctx, 'annual_trial_balance', 'ميزان المراجعة السنوي', {
    sections: [
      section(
        'trial_balance',
        'ميزان المراجعة',
        [
          { key: 'code', label: 'رقم الحساب', kind: 'text' },
          { key: 'description', label: 'اسم الحساب', kind: 'text' },
          { key: 'type_label', label: 'التصنيف', kind: 'text' },
          { key: 'opening_debit', label: 'افتتاحي مدين', kind: 'money' },
          { key: 'opening_credit', label: 'افتتاحي دائن', kind: 'money' },
          { key: 'period_debit', label: 'حركة الفترة مدين', kind: 'money' },
          { key: 'period_credit', label: 'حركة الفترة دائن', kind: 'money' },
          { key: 'closing_entry_debit', label: 'قيد الإقفال مدين', kind: 'money' },
          { key: 'closing_entry_credit', label: 'قيد الإقفال دائن', kind: 'money' },
          { key: 'ending_debit', label: 'ختامي مدين', kind: 'money' },
          { key: 'ending_credit', label: 'ختامي دائن', kind: 'money' },
        ],
        rows,
        {
          totals,
          notes_ar: 'حركة الفترة لا تشمل قيد إقفال السنة المالية؛ عمود قيد الإقفال يعرض أثر قيد إقفال السنة، والرصيد الختامي هو الرصيد التراكمي بعد الإقفال.',
        },
      ),
    ],
    kpis: [
      kpi('period_debit', 'حركة الفترة مدين', totals.period_debit),
      kpi('period_credit', 'حركة الفترة دائن', totals.period_credit),
      kpi('ending_debit', 'الختامي مدين', totals.ending_debit),
      kpi('ending_credit', 'الختامي دائن', totals.ending_credit),
      kpi('balanced', 'توازن ميزان المراجعة', balanced ? 'متوازن' : 'غير متوازن', 'text'),
    ],
    totals: { ...totals, balanced },
    notes_ar: 'يعرض ميزان المراجعة الأرصدة الافتتاحية وحركة الفترة وقيد الإقفال والأرصدة الختامية لكل حساب.',
    warnings,
  });
}

export function generateGeneralLedger(db, ctx, options = {}) {
  const selectedCode = options.account_code ?? options.accountCode ?? null;
  const accounts = db.prepare('SELECT code, name_ar, type FROM accounts ORDER BY code').all();
  const openingDate = dayBefore(ctx.year_start);
  const openingTb = getTrialBalance(db, openingDate);
  const endingTb = getTrialBalance(db, ctx.year_end);
  const openingByCode = new Map(openingTb.map((a) => [a.code, a]));
  const endingByCode = new Map(endingTb.map((a) => [a.code, a]));

  const activityRows = db.prepare(`SELECT jl.account_code AS code,
      COALESCE(SUM(jl.debit), 0) AS debit,
      COALESCE(SUM(jl.credit), 0) AS credit
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND je.entry_date >= ? AND je.entry_date <= ?
    GROUP BY jl.account_code`).all(ctx.year_start, ctx.year_end);
  const activityByCode = new Map(activityRows.map((r) => [r.code, r]));

  const targetAccounts = selectedCode
    ? accounts.filter((a) => a.code === String(selectedCode))
    : accounts.filter((a) => {
      const opening = Number(openingByCode.get(a.code)?.balance ?? 0);
      const ending = Number(endingByCode.get(a.code)?.balance ?? 0);
      const activity = activityByCode.get(a.code);
      return opening !== 0 || ending !== 0 || Number(activity?.debit ?? 0) !== 0 || Number(activity?.credit ?? 0) !== 0;
    });

  const indexRows = targetAccounts.map((account) => {
    const opening = Number(openingByCode.get(account.code)?.balance ?? 0);
    const ending = Number(endingByCode.get(account.code)?.balance ?? 0);
    const activity = activityByCode.get(account.code);
    return {
      code: account.code,
      description: account.name_ar,
      type_label: TYPE_AR[account.type] ?? account.type,
      opening_balance: opening,
      period_debit: Number(activity?.debit ?? 0),
      period_credit: Number(activity?.credit ?? 0),
      closing_balance: ending,
    };
  });

  const lineStmt = db.prepare(`SELECT je.entry_date AS date, je.reference_type AS reference_type,
      je.description, jl.memo, jl.debit, jl.credit
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND jl.account_code = ?
      AND je.entry_date >= ? AND je.entry_date <= ?
    ORDER BY je.entry_date, je.id, jl.id`);

  const ledgerSections = targetAccounts.map((account) => {
    const opening = Number(openingByCode.get(account.code)?.balance ?? 0);
    const lines = lineStmt.all(account.code, ctx.year_start, ctx.year_end);
    let running = opening;
    const rows = [{
      date: '',
      reference_type: 'opening',
      reference_label: 'رصيد أول الفترة',
      description: 'رصيد أول الفترة',
      memo: '',
      debit: 0,
      credit: 0,
      running_balance: running,
    }];
    for (const line of lines) {
      running += Number(line.debit) - Number(line.credit);
      rows.push({
        date: line.date,
        reference_type: line.reference_type,
        reference_label: REFERENCE_AR[line.reference_type] ?? 'قيد محاسبي',
        description: line.description,
        memo: line.memo ?? '',
        debit: Number(line.debit),
        credit: Number(line.credit),
        running_balance: running,
      });
    }
    return section(
      `ledger_${account.code}`,
      `دفتر الأستاذ — ${account.code} ${account.name_ar}`,
      [
        { key: 'date', label: 'التاريخ', kind: 'date' },
        { key: 'reference_label', label: 'نوع المرجع', kind: 'text' },
        { key: 'description', label: 'البيان', kind: 'text' },
        { key: 'memo', label: 'ملاحظات', kind: 'text' },
        { key: 'debit', label: 'مدين', kind: 'money' },
        { key: 'credit', label: 'دائن', kind: 'money' },
        { key: 'running_balance', label: 'الرصيد المتحرك', kind: 'money' },
      ],
      rows,
      {
        totals: {
          debit: sum(rows, 'debit'),
          credit: sum(rows, 'credit'),
          running_balance: running,
        },
        notes_ar: `الرصيد الافتتاحي ${opening} (مدين موجب/دائن سالب) والرصيد الختامي ${running}.`,
      },
    );
  });

  const indexSection = section(
    'account_index',
    'فهرس الحسابات',
    [
      { key: 'code', label: 'رقم الحساب', kind: 'text' },
      { key: 'description', label: 'اسم الحساب', kind: 'text' },
      { key: 'type_label', label: 'التصنيف', kind: 'text' },
      { key: 'opening_balance', label: 'رصيد أول الفترة', kind: 'money' },
      { key: 'period_debit', label: 'مدين الفترة', kind: 'money' },
      { key: 'period_credit', label: 'دائن الفترة', kind: 'money' },
      { key: 'closing_balance', label: 'رصيد آخر الفترة', kind: 'money' },
    ],
    indexRows,
    {
      totals: {
        opening_balance: sum(indexRows, 'opening_balance'),
        period_debit: sum(indexRows, 'period_debit'),
        period_credit: sum(indexRows, 'period_credit'),
        closing_balance: sum(indexRows, 'closing_balance'),
      },
      notes_ar: 'الأرصدة موجبة للمدين وسالبة للدائن. يشمل دفتر الأستاذ جميع القيود النشطة بما فيها قيد إقفال السنة إن وُجد.',
    },
  );

  const warnings = [];
  if (selectedCode && targetAccounts.length === 0) {
    warnings.push(`لا يوجد حساب بالرقم ${selectedCode}.`);
  }
  return buildAnnualReport(ctx, 'general_ledger', 'دفتر الأستاذ العام', {
    sections: [indexSection, ...ledgerSections],
    kpis: [
      kpi('accounts_count', 'عدد الحسابات', indexRows.length, 'number'),
      kpi('period_debit', 'إجمالي مدين الفترة', sum(indexRows, 'period_debit')),
      kpi('period_credit', 'إجمالي دائن الفترة', sum(indexRows, 'period_credit')),
    ],
    totals: {
      accounts_count: indexRows.length,
      opening_balance: sum(indexRows, 'opening_balance'),
      period_debit: sum(indexRows, 'period_debit'),
      period_credit: sum(indexRows, 'period_credit'),
      closing_balance: sum(indexRows, 'closing_balance'),
    },
    notes_ar: 'يعرض دفتر الأستاذ العام حركة كل حساب مع الرصيد الافتتاحي والرصيد المتحرك والرصيد الختامي.',
    warnings,
  });
}

export function generateStatementOfChangesInEquity(db, ctx) {
  const equityAccounts = ['301', '302', '3021', '3022', '303'];
  const openingDate = dayBefore(ctx.year_start);
  const openingTb = getTrialBalance(db, openingDate);
  const openingByCode = new Map(openingTb.map((a) => [a.code, a]));
  const periodTb = getPeriodTrialBalance(db, ctx.year_start, ctx.year_end, { excludeYearEndClose: true });
  const periodByCode = new Map(periodTb.map((a) => [a.code, a]));
  const allAccounts = new Map(db.prepare('SELECT code, name_ar FROM accounts').all().map((a) => [a.code, a.name_ar]));

  const closingRows = db.prepare(`SELECT jl.account_code AS code,
      COALESCE(SUM(jl.credit), 0) AS credit,
      COALESCE(SUM(jl.debit), 0) AS debit
    FROM journal_entry_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.is_voided = 0 AND je.reference_type = 'year_end_close'
      AND je.entry_date >= ? AND je.entry_date <= ?
      AND jl.account_code IN ('301', '302', '3021', '3022', '303')
    GROUP BY jl.account_code`).all(ctx.year_start, ctx.year_end);
  const closingByCode = new Map(closingRows.map((r) => [r.code, r]));

  const rows = equityAccounts.map((code) => {
    const openingRaw = Number(openingByCode.get(code)?.balance ?? 0);
    const opening = -openingRaw || 0;
    const period = periodByCode.get(code);
    const increases = Number(period?.total_credit ?? 0);
    const decreases = Number(period?.total_debit ?? 0);
    const transferCredit = Number(closingByCode.get(code)?.credit ?? 0);
    const transferDebit = Number(closingByCode.get(code)?.debit ?? 0);
    const closingTransfer = transferCredit - transferDebit;
    return {
      code,
      description: allAccounts.get(code) ?? code,
      opening_balance: opening,
      period_increases: increases,
      period_decreases: decreases,
      closing_transfer: closingTransfer,
      closing_balance: opening + increases - decreases + closingTransfer,
    };
  });

  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const netResult = pnl.net_result;
  if (!ctx.is_closed) {
    rows.push({
      code: '',
      description: 'نتيجة السنة الحالية غير المقفلة',
      opening_balance: 0,
      period_increases: 0,
      period_decreases: 0,
      closing_transfer: 0,
      closing_balance: netResult,
    });
  }

  // Opening equity total excludes the synthetic unclosed result row (its opening_balance is 0 anyway).
  const totalOpening = sum(rows.filter((r) => r.code !== ''), 'opening_balance');
  const totalClosing = sum(rows, 'closing_balance');
  const capitalAdditions = rows.find((r) => r.code === '301')?.period_increases ?? 0;
  const ownerDrawings = rows.find((r) => r.code === '302')?.period_decreases ?? 0;
  const familyDrawings = rows.find((r) => r.code === '3021')?.period_decreases ?? 0;
  const otherDrawings = rows.find((r) => r.code === '3022')?.period_decreases ?? 0;
  const totalDrawings = ownerDrawings + familyDrawings + otherDrawings;
  const closingTransferTotal = sum(rows.filter((r) => r.code !== ''), 'closing_transfer');
  const fp = calculateFinancialPosition(db, ctx.year_end);
  const reconciled = totalOpening + capitalAdditions - totalDrawings + netResult === totalClosing
    && totalClosing === fp.total_equity;
  const warnings = [];
  if (!reconciled) warnings.push('تحذير: قائمة التغير في حقوق الملكية لا تطابق إجمالي حقوق الملكية في المركز المالي.');

  const reconciliationRows = [
    { description: 'رصيد أول الفترة', amount: totalOpening },
    { description: 'إضافات رأس المال (301)', amount: capitalAdditions },
    { description: 'سحوبات المالك (302)', amount: -ownerDrawings },
    { description: 'سحوبات العائلة (3021)', amount: -familyDrawings },
    { description: 'سحوبات أخرى (3022)', amount: -otherDrawings },
    { description: 'صافي نتيجة السنة المالية', amount: netResult },
    { description: 'رصيد آخر الفترة', amount: totalClosing },
  ];

  return buildAnnualReport(ctx, 'statement_of_changes_in_equity', 'قائمة التغير في حقوق الملكية', {
    sections: [
      section(
        'equity_components',
        'مكونات حقوق الملكية',
        [
          { key: 'code', label: 'رقم الحساب', kind: 'text' },
          { key: 'description', label: 'المكوّن', kind: 'text' },
          { key: 'opening_balance', label: 'رصيد أول الفترة', kind: 'money' },
          { key: 'period_increases', label: 'زيادات الفترة (دائن)', kind: 'money' },
          { key: 'period_decreases', label: 'انخفاضات الفترة (مدين)', kind: 'money' },
          { key: 'closing_transfer', label: 'أثر قيد الإقفال', kind: 'money' },
          { key: 'closing_balance', label: 'رصيد آخر الفترة', kind: 'money' },
        ],
        rows,
        {
          totals: {
            opening_balance: totalOpening,
            period_increases: sum(rows, 'period_increases'),
            period_decreases: sum(rows, 'period_decreases'),
            closing_transfer: closingTransferTotal,
            closing_balance: totalClosing,
          },
          notes_ar: 'السحوبات تظهر كانخفاض في حقوق الملكية وليست مصروفاً. ترحيل نتيجة السنة إلى أرباح سنوات سابقة (303) إعادة تصنيف داخل حقوق الملكية ولا يغيّر إجماليها.',
        },
      ),
      section(
        'equity_reconciliation',
        'مطابقة إجمالي حقوق الملكية',
        [
          { key: 'description', label: 'البيان', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        reconciliationRows,
        {
          totals: {
            opening_equity: totalOpening,
            capital_additions: capitalAdditions,
            owner_drawings: ownerDrawings,
            family_drawings: familyDrawings,
            other_drawings: otherDrawings,
            total_drawings: totalDrawings,
            net_result: netResult,
            closing_equity: totalClosing,
            reconciled,
          },
        },
      ),
    ],
    kpis: [
      kpi('opening_equity', 'رصيد أول الفترة', totalOpening),
      kpi('capital_additions', 'إضافات رأس المال', capitalAdditions),
      kpi('total_drawings', 'إجمالي السحوبات النهائية', totalDrawings),
      kpi('net_result', 'صافي نتيجة السنة', netResult),
      kpi('closing_equity', 'رصيد آخر الفترة', totalClosing),
      kpi('reconciled', 'مطابقة المركز المالي', reconciled ? 'مطابق' : 'غير مطابق', 'text'),
    ],
    totals: {
      opening_equity: totalOpening,
      capital_additions: capitalAdditions,
      owner_drawings: ownerDrawings,
      family_drawings: familyDrawings,
      other_drawings: otherDrawings,
      total_drawings: totalDrawings,
      net_result: netResult,
      closing_transfer: closingTransferTotal,
      closing_equity: totalClosing,
      reconciled,
    },
    notes_ar: 'تعرض القائمة رأس المال والسحوبات وأرباح سنوات سابقة ونتيجة السنة الحالية وأثر قيد الإقفال على حقوق الملكية.',
    warnings,
  });
}
