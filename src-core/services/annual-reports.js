import { AppError } from '../errors.js';
import { resolveAnnualContext } from './annual/context.js';
import { generateAnnualProfitAndLoss } from './annual/profit-and-loss.js';
import { generateAnnualFinancialPosition, generateOpeningBalances } from './annual/financial-position.js';
import { generateAnnualTrialBalance, generateGeneralLedger, generateStatementOfChangesInEquity } from './annual/trial-balance.js';
import { generateAnnualCashFlow } from './annual/cash-flow.js';
import { generateYearEndInventoryValuation } from './annual/inventory.js';
import { generateAnnualReceivables } from './annual/receivables.js';
import { generateAnnualPayables } from './annual/payables.js';
import { generateAnnualCashReconciliation } from './annual/cash-reconciliation.js';
import { generateAccountAnomalyReview } from './annual/anomaly.js';
import { generateYearEndChecklist } from './annual/checklist.js';
import { generateAnnualFinancialRatios } from './annual/ratios.js';
import {
  generateAnnualSalesAnalysis,
  generateAnnualExpenseAnalysis,
  generateAnnualPurchasesAnalysis,
  generateAnnualWastageAnalysis,
  generateMonthlyFinancialTrend,
} from './annual/performance.js';
import { generateAnnualSummary } from './annual/summary.js';

export const ANNUAL_REPORT_LIST = Object.freeze([
  { key: 'annual_summary', title_ar: 'ملخص السنة المالية', group: 'landing', landing: true },
  { key: 'annual_profit_and_loss', title_ar: 'قائمة الدخل السنوية', group: 'financial_statements' },
  { key: 'annual_financial_position', title_ar: 'المركز المالي السنوي', group: 'financial_statements' },
  { key: 'annual_trial_balance', title_ar: 'ميزان المراجعة السنوي', group: 'financial_statements' },
  { key: 'general_ledger', title_ar: 'دفتر الأستاذ العام', group: 'financial_statements' },
  { key: 'annual_cash_flow', title_ar: 'قائمة التدفقات النقدية السنوية', group: 'financial_statements' },
  { key: 'statement_of_changes_in_equity', title_ar: 'قائمة التغير في حقوق الملكية', group: 'financial_statements' },
  { key: 'opening_balances', title_ar: 'تقرير الأرصدة الافتتاحية', group: 'financial_statements' },
  { key: 'annual_sales_analysis', title_ar: 'تحليل المبيعات السنوي', group: 'business_performance' },
  { key: 'annual_expense_analysis', title_ar: 'تحليل المصروفات السنوي', group: 'business_performance' },
  { key: 'annual_purchases_analysis', title_ar: 'تحليل المشتريات السنوي', group: 'business_performance' },
  { key: 'annual_wastage_analysis', title_ar: 'تحليل الهالك والفاقد السنوي', group: 'business_performance' },
  { key: 'year_end_inventory_valuation', title_ar: 'تقييم المخزون الدفتري في نهاية السنة', group: 'business_performance' },
  { key: 'monthly_financial_trend', title_ar: 'الاتجاه المالي الشهري', group: 'business_performance' },
  { key: 'annual_receivables', title_ar: 'تقرير الذمم المدينة — ضوابط وسجلات', group: 'financial_control' },
  { key: 'annual_payables_debts', title_ar: 'تقرير الذمم الدائنة والالتزامات', group: 'financial_control' },
  { key: 'annual_cash_reconciliation', title_ar: 'ملخص التسوية النقدية السنوي', group: 'financial_control' },
  { key: 'account_anomaly_review', title_ar: 'مراجعة حركة الحسابات والاستثناءات', group: 'financial_control' },
  { key: 'year_end_checklist', title_ar: 'قائمة تحقق إقفال السنة', group: 'financial_control' },
  { key: 'annual_financial_ratios', title_ar: 'المؤشرات المالية السنوية', group: 'indicators' },
]);

export const ANNUAL_REPORT_GROUPS = Object.freeze([
  { key: 'financial_statements', title_ar: 'القوائم المالية' },
  { key: 'business_performance', title_ar: 'الأداء التشغيلي' },
  { key: 'financial_control', title_ar: 'الرقابة المالية' },
  { key: 'indicators', title_ar: 'المؤشرات المالية' },
]);

export function getAnnualReportList() {
  return {
    landing: ANNUAL_REPORT_LIST[0],
    reports: ANNUAL_REPORT_LIST.filter((r) => !r.landing),
    groups: ANNUAL_REPORT_GROUPS,
    detailed_count: ANNUAL_REPORT_LIST.filter((r) => !r.landing).length,
  };
}

/** Generates one annual report for the selected fiscal year. Read-only. */
export function generateAnnualReport(db, key, options = {}) {
  if (!ANNUAL_REPORT_LIST.some((r) => r.key === key)) {
    throw new AppError('UNKNOWN_ANNUAL_REPORT', `تقرير سنوي غير معروف: ${key}`);
  }
  const ctx = resolveAnnualContext(db, options);
  switch (key) {
    case 'annual_summary':
      return generateAnnualSummary(db, ctx);
    case 'annual_profit_and_loss':
      return generateAnnualProfitAndLoss(db, ctx);
    case 'annual_financial_position':
      return generateAnnualFinancialPosition(db, ctx);
    case 'annual_trial_balance':
      return generateAnnualTrialBalance(db, ctx);
    case 'general_ledger':
      return generateGeneralLedger(db, ctx, options);
    case 'annual_cash_flow':
      return generateAnnualCashFlow(db, ctx);
    case 'statement_of_changes_in_equity':
      return generateStatementOfChangesInEquity(db, ctx);
    case 'opening_balances':
      return generateOpeningBalances(db, ctx);
    case 'year_end_inventory_valuation':
      return generateYearEndInventoryValuation(db, ctx);
    case 'annual_receivables':
      return generateAnnualReceivables(db, ctx);
    case 'annual_payables_debts':
      return generateAnnualPayables(db, ctx);
    case 'annual_cash_reconciliation':
      return generateAnnualCashReconciliation(db, ctx);
    case 'account_anomaly_review':
      return generateAccountAnomalyReview(db, ctx);
    case 'year_end_checklist':
      return generateYearEndChecklist(db, ctx);
    case 'annual_financial_ratios':
      return generateAnnualFinancialRatios(db, ctx);
    case 'annual_sales_analysis':
      return generateAnnualSalesAnalysis(db, ctx);
    case 'annual_expense_analysis':
      return generateAnnualExpenseAnalysis(db, ctx);
    case 'annual_purchases_analysis':
      return generateAnnualPurchasesAnalysis(db, ctx);
    case 'annual_wastage_analysis':
      return generateAnnualWastageAnalysis(db, ctx);
    case 'monthly_financial_trend':
      return generateMonthlyFinancialTrend(db, ctx);
    default:
      throw new AppError('UNKNOWN_ANNUAL_REPORT', `التقرير السنوي غير متاح بعد: ${key}`);
  }
}

/** Generates every detailed annual report plus the landing summary. */
export function generateAnnualPackage(db, options = {}) {
  const ctx = resolveAnnualContext(db, options);
  return {
    fiscal_year: ctx.year,
    period: ctx.period,
    status: ctx.status,
    summary: generateAnnualSummary(db, ctx),
    reports: ANNUAL_REPORT_LIST.filter((r) => !r.landing).map((r) => ({
      ...generateAnnualReport(db, r.key, { ...options, fiscal_year: ctx.year }),
    })),
  };
}
