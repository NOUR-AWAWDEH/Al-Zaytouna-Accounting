import { getCashBalance, getPeriodTrialBalance } from '../accounting/journal.js';
import { expensesSummary } from './expenses.js';
import { fundingSummary } from './funding.js';
import { liabilitiesSummary } from './liabilities.js';
import { purchasesSummary } from './purchases.js';
import { salesSummary } from './sales.js';
import { withdrawalsSummary } from './withdrawals.js';
import { getCashStatus } from './cash.js';
import { wastageSummary } from './wastage.js';
import { getFiscalYearForDate, listFiscalYears } from './fiscal-years.js';

function monthBounds(date) {
  const [y, m] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay)}` };
}

function profitAndLoss(db, fromDate, toDate) {
  const tb = getPeriodTrialBalance(db, fromDate, toDate, { excludeYearEndClose: true });
  const revenue = tb.filter((a) => a.type === 'revenue').reduce((s, a) => s - a.balance, 0);
  const expenses = tb.filter((a) => a.type === 'expense').reduce((s, a) => s + a.balance, 0);
  return { revenue, expenses, net: revenue - expenses, cogs: tb.find((a) => a.code === '501')?.balance ?? 0 };
}

/** All dashboard figures are computed directly from the SQLite database. */
export function getDashboard(db, date = new Date().toISOString().slice(0, 10)) {
  const month = monthBounds(date);
  const fiscalYear = getFiscalYearForDate(db, date);
  const fiscalSummary = listFiscalYears(db);
  const profitPeriodStart = fiscalYear?.year_start ?? `${date.slice(0, 4)}-01-01`;
  const todaySales = salesSummary(db, { from: date, to: date });
  const todayPurchases = purchasesSummary(db, { from: date, to: date });
  const todayExpenses = expensesSummary(db, { from: date, to: date });
  const todayCash = db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 0) AS receipts,
    COALESCE(SUM(CASE WHEN direction = 'out' AND reference_type != 'withdrawal' THEN amount ELSE 0 END), 0) AS payments,
    COALESCE(SUM(CASE WHEN direction = 'out' AND reference_type = 'withdrawal' THEN amount ELSE 0 END), 0) AS withdrawals
    FROM cash_movements WHERE entry_date = ?`).get(date);
  const todayWithdrawals = withdrawalsSummary(db, { from: date, to: date });
  const todayWastage = wastageSummary(db, { from: date, to: date });
  const allWithdrawals = withdrawalsSummary(db);
  const cashStatus = getCashStatus(db, date);
  const currentMonth = {
    from: month.from,
    to: month.to,
    sales: salesSummary(db, month),
    purchases: purchasesSummary(db, month),
    expenses: expensesSummary(db, month),
    wastage: wastageSummary(db, month),
    withdrawals: withdrawalsSummary(db, month),
    funding: fundingSummary(db, month),
    net_cash_movement: db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 0) -
      COALESCE(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 0) AS net
      FROM cash_movements WHERE entry_date >= ? AND entry_date <= ?`).get(month.from, month.to).net,
  };

  return {
    date,
    today_sales: todaySales.total,
    today_cash_sales: todaySales.cash_total,
    today_credit_sales: todaySales.credit_total,
    today_purchases: todayPurchases.total,
    today_expenses: todayExpenses.total,
    today_wastage: todayWastage.total_cost,
    today_wastage_estimated: todayWastage.estimated_total,
    total_wastage: wastageSummary(db).total_cost,
    today_net_cash_movement: Number(todayCash.receipts) - Number(todayCash.payments) - Number(todayCash.withdrawals),
    today_cash_receipts: Number(todayCash.receipts),
    today_cash_payments: Number(todayCash.payments) + Number(todayCash.withdrawals),
    today_withdrawals: todayWithdrawals.total,
    expected_cash_balance: getCashBalance(db, date),
    // Counted cash only: a derived (unverified) closing is not actual cash.
    actual_cash_balance: cashStatus.last_actual_balance,
    actual_cash_as_of: cashStatus.last_actual_balance !== null ? cashStatus.last_session_date : null,
    last_cash_close_date: cashStatus.last_session_date,
    last_closing_method: cashStatus.last_closing_method,
    last_derived_balance: cashStatus.last_derived_balance,
    unclosed_cash_days: cashStatus.unclosed_days,
    unclosed_cash_count: cashStatus.unclosed_count,
    earliest_unclosed_cash_date: cashStatus.earliest_unclosed_date,
    total_personal_withdrawals: allWithdrawals.owner_total,
    total_family_withdrawals: allWithdrawals.family_total,
    total_other_withdrawals: allWithdrawals.other_total,
    outstanding_advances: allWithdrawals.outstanding_advances,
    total_funding: fundingSummary(db).total,
    repayable_funding: fundingSummary(db).repayable_total,
    total_liabilities: liabilitiesSummary(db).remaining_balance,
    profit_and_loss: profitAndLoss(db, profitPeriodStart, date),
    current_month: currentMonth,
    fiscal_year: fiscalYear,
    current_fiscal_year: fiscalSummary.current_fiscal_year,
    fiscal_years_pending_close: fiscalSummary.pending_close_years,
    profit_accuracy_note_ar: 'يُحتسب صافي الربح بعد تكلفة البضاعة المباعة المسجلة يدوياً من استهلاك المخزون؛ سجّل الاستهلاك من صفحة المشتريات لتحديث النتيجة.',
  };
}
