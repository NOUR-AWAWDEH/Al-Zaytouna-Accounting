import { getCashBalance, getTrialBalance } from '../../accounting/journal.js';
import { CODE } from '../../db/accounts.js';
import { getFiscalYearOpeningBalances } from '../fiscal-years.js';
import { buildAnnualReport, kpi, section, sum } from './context.js';

function typeLabel(type) {
  return {
    asset: 'أصول',
    liability: 'خصوم',
    equity: 'حقوق ملكية',
    revenue: 'إيرادات',
    expense: 'مصروفات',
  }[type] ?? type;
}

/** Cumulative financial position at fiscal year-end, including unclosed result. */
export function calculateFinancialPosition(db, asOfDate) {
  const tb = getTrialBalance(db, asOfDate);
  const assetRows = [];
  const liabilityRows = [];
  const equityRows = [];

  for (const account of tb) {
    if (account.type === 'asset' && account.balance !== 0) {
      assetRows.push({
        section: 'أصول',
        code: account.code,
        description: account.name_ar,
        amount: account.balance,
      });
    } else if (account.type === 'liability' && account.balance !== 0) {
      liabilityRows.push({
        section: 'خصوم',
        code: account.code,
        description: account.name_ar,
        amount: -account.balance,
      });
    } else if (account.type === 'equity' && (account.balance !== 0 || account.code === CODE.RETAINED_EARNINGS)) {
      equityRows.push({
        section: 'حقوق ملكية',
        code: account.code,
        description: account.name_ar,
        amount: -account.balance,
      });
    }
  }

  const revenueTotal = tb.filter((a) => a.type === 'revenue').reduce((s, a) => s - a.balance, 0);
  const expenseTotal = tb.filter((a) => a.type === 'expense').reduce((s, a) => s + a.balance, 0);
  const currentResult = revenueTotal - expenseTotal;
  if (currentResult !== 0) {
    equityRows.push({
      section: 'حقوق ملكية',
      code: '',
      description: 'نتيجة السنة الحالية غير المقفلة',
      amount: currentResult,
    });
  }

  const totalAssets = sum(assetRows, 'amount');
  const totalLiabilities = sum(liabilityRows, 'amount');
  const equityAccounts = tb.filter((a) => a.type === 'equity').reduce((s, a) => s - a.balance, 0);
  const totalEquity = equityAccounts + currentResult;
  const retainedEarnings = -(tb.find((a) => a.code === CODE.RETAINED_EARNINGS)?.balance ?? 0) || 0;
  const drawings = tb
    .filter((a) => [CODE.OWNER_DRAWINGS, CODE.FAMILY_WITHDRAWALS, CODE.OTHER_WITHDRAWALS].includes(a.code))
    .reduce((s, a) => s + a.balance, 0);

  return {
    as_of: asOfDate,
    rows: [...assetRows, ...liabilityRows, ...equityRows],
    assets: assetRows,
    liabilities: liabilityRows,
    equity: equityRows,
    total_assets: totalAssets,
    total_liabilities: totalLiabilities,
    total_equity: totalEquity,
    equity_accounts: equityAccounts,
    retained_earnings: retainedEarnings,
    drawings,
    current_result: currentResult,
    cogs: Number(tb.find((a) => a.code === CODE.COGS)?.balance ?? 0),
    cash: getCashBalance(db, asOfDate),
    equation_balanced: totalAssets === totalLiabilities + totalEquity,
  };
}

export function generateAnnualFinancialPosition(db, ctx) {
  const fp = calculateFinancialPosition(db, ctx.year_end);
  const warnings = [];
  if (!fp.equation_balanced) warnings.push('تحذير: معادلة المركز المالي غير متوازنة؛ راجع القيود والأرصدة.');
  if (fp.retained_earnings !== 0 || fp.current_result !== 0) {
    // Informational, no warning needed; retained earnings is shown separately.
  }
  const rows = fp.rows.map((row) => ({ ...row, type_label: typeLabel(row.section === 'أصول' ? 'asset' : row.section === 'خصوم' ? 'liability' : 'equity') }));
  return buildAnnualReport(ctx, 'annual_financial_position', 'المركز المالي السنوي', {
    sections: [
      section(
        'financial_position',
        'المركز المالي',
        [
          { key: 'section', label: 'التصنيف', kind: 'text' },
          { key: 'code', label: 'رقم الحساب', kind: 'text' },
          { key: 'description', label: 'البند', kind: 'text' },
          { key: 'amount', label: 'المبلغ (شيكل)', kind: 'money' },
        ],
        rows,
        {
          notes_ar: 'الأصول موجبة (مدينة)، الخصوم وحقوق الملكية موجبة (دائنة)، وسحوبات المالك تظهر بقيمة سالبة ضمن حقوق الملكية. تُعرض نتيجة السنة الحالية غير المقفلة ضمن حقوق الملكية حتى إقفال السنة.',
        },
      ),
    ],
    kpis: [
      kpi('assets', 'إجمالي الأصول', fp.total_assets),
      kpi('liabilities', 'إجمالي الخصوم', fp.total_liabilities),
      kpi('equity', 'إجمالي حقوق الملكية', fp.total_equity),
      kpi('retained_earnings', 'أرباح سنوات سابقة (303)', fp.retained_earnings),
      kpi('cash', 'النقدية (101)', fp.cash),
      kpi('equation_balanced', 'معادلة المركز المالي', fp.equation_balanced ? 'متوازنة' : 'غير متوازنة', 'text'),
    ],
    totals: {
      assets: fp.total_assets,
      liabilities: fp.total_liabilities,
      equity: fp.total_equity,
      equity_accounts: fp.equity_accounts,
      retained_earnings: fp.retained_earnings,
      drawings: fp.drawings,
      current_result: fp.current_result,
      cogs: fp.cogs,
      cash: fp.cash,
      equation_balanced: fp.equation_balanced,
    },
    notes_ar: 'تُعرض الأرصدة التراكمية حسب القيود النشطة حتى نهاية السنة المالية. يُتحقق من المعادلة: الأصول = الخصوم + حقوق الملكية (بما فيها نتيجة السنة الحالية غير المقفلة).',
    warnings,
  });
}

export function generateOpeningBalances(db, ctx) {
  const opening = getFiscalYearOpeningBalances(db, ctx.year);
  const openingRows = opening.rows.map((row) => ({
    code: row.code,
    description: row.name_ar,
    type_label: typeLabel(row.type),
    debit: row.debit,
    credit: row.credit,
  }));

  const priorYear = ctx.year - 1;
  const priorRow = db.prepare('SELECT * FROM fiscal_years WHERE year = ?').get(priorYear);
  const warnings = [];
  let priorComparisonRows = [];
  let priorTotalDifference = 0;
  let priorExists = false;
  if (priorRow) {
    priorExists = true;
    const priorTb = getTrialBalance(db, priorRow.year_end);
    const priorByCode = new Map(priorTb.map((a) => [a.code, a]));
    const openingByCode = new Map(opening.rows.map((r) => [r.code, r]));
    const codes = [...new Set([...openingByCode.keys(), ...priorByCode.keys()])]
      .filter((code) => {
        const open = openingByCode.get(code);
        const prior = priorByCode.get(code);
        return (open && (open.debit !== 0 || open.credit !== 0)) || (prior && prior.balance !== 0);
      })
      .sort();
    priorComparisonRows = codes.map((code) => {
      const open = openingByCode.get(code);
      const prior = priorByCode.get(code);
      const openingNet = open ? Number(open.debit) - Number(open.credit) : 0;
      const priorClosingNet = Number(prior?.balance ?? 0);
      const difference = openingNet - priorClosingNet;
      priorTotalDifference += Math.abs(difference);
      return {
        code,
        description: open?.name_ar ?? prior?.name_ar ?? '',
        opening_net: openingNet,
        prior_closing_net: priorClosingNet,
        difference,
      };
    });
    if (priorTotalDifference !== 0) {
      warnings.push('تحذير: توجد فروق بين الأرصدة الافتتاحية المشتقة وإقفال السنة السابقة؛ راجع القيود.');
    }
    if (priorRow.status !== 'closed') {
      warnings.push('السنة المالية السابقة غير مغلقة؛ الأرصدة الافتتاحية مشتقة من الحركات التراكمية وليست ناتجة عن قفل سنة سابقة.');
    }
  } else {
    warnings.push('لا توجد سنة مالية سابقة ضمن نطاق النظام؛ هذه السنة الأولى والأرصدة الافتتاحية مشتقة من الحركات السابقة لتاريخ بدايتها.');
  }

  const revenueExpenseOpening = opening.rows.filter((r) => ['revenue', 'expense'].includes(r.type) && (r.debit !== 0 || r.credit !== 0));
  if (revenueExpenseOpening.length) {
    warnings.push('تحذير: تظهر أرصدة افتتاحية في حسابات إيرادات أو مصروفات؛ يجب إقفال السنة السابقة أولاً.');
  }
  const balanced = opening.totals.debit === opening.totals.credit;
  if (!balanced) warnings.push('تحذير: مجموع الأرصدة الافتتاحية المدينة لا يساوي الدائنة.');

  const sections = [
    section(
      'opening_balances',
      'الأرصدة الافتتاحية المشتقة',
      [
        { key: 'code', label: 'رقم الحساب', kind: 'text' },
        { key: 'description', label: 'الحساب', kind: 'text' },
        { key: 'type_label', label: 'التصنيف', kind: 'text' },
        { key: 'debit', label: 'مدين', kind: 'money' },
        { key: 'credit', label: 'دائن', kind: 'money' },
      ],
      openingRows,
      {
        totals: { debit: opening.totals.debit, credit: opening.totals.credit },
        notes_ar: `كما في تاريخ ${opening.as_of}. تُحتسب الأرصدة الافتتاحية من الأرصدة التراكمية حتى اليوم السابق لبداية السنة، دون إنشاء قيود افتتاحية صناعية.`,
      },
    ),
    section(
      'prior_closing_comparison',
      'مقارنة مع إقفال السنة السابقة',
      [
        { key: 'code', label: 'رقم الحساب', kind: 'text' },
        { key: 'description', label: 'الحساب', kind: 'text' },
        { key: 'opening_net', label: 'الرصيد الافتتاحي (مدين − دائن)', kind: 'money' },
        { key: 'prior_closing_net', label: 'رصيد إقفال السنة السابقة (مدين − دائن)', kind: 'money' },
        { key: 'difference', label: 'الفرق', kind: 'money' },
      ],
      priorComparisonRows,
      {
        notes_ar: priorExists
          ? `مقارنة مع السنة المالية ${priorYear} (${priorRow.status === 'closed' ? 'مغلقة' : 'مفتوحة'}).`
          : 'لا توجد سنة مالية سابقة للمقارنة.',
      },
    ),
  ];

  return buildAnnualReport(ctx, 'opening_balances', 'تقرير الأرصدة الافتتاحية', {
    sections,
    kpis: [
      kpi('opening_debit', 'إجمالي الافتتاحي المدين', opening.totals.debit),
      kpi('opening_credit', 'إجمالي الافتتاحي الدائن', opening.totals.credit),
      kpi('balanced', 'توازن الأرصدة الافتتاحية', balanced ? 'متوازنة' : 'غير متوازنة', 'text'),
      kpi('prior_difference', 'إجمالي فروق المقارنة', priorTotalDifference),
    ],
    totals: {
      opening_debit: opening.totals.debit,
      opening_credit: opening.totals.credit,
      balanced,
      prior_exists: priorExists,
      prior_total_difference: priorTotalDifference,
      as_of: opening.as_of,
    },
    extra: { opening_as_of: opening.as_of },
    notes_ar: 'الأرصدة الافتتاحية مشتقة من الأرصدة التراكمية ولا تُنشأ لها قيود افتتاحية إضافية.',
    warnings,
  });
}
