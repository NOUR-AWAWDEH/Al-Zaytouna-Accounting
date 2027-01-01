import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSys, makeTempContext, executeCommand, assertArabic, snapshotDb, assertIntegrity,
} from './helpers.mjs';
import { roleCanRun } from '../src-core/auth/permissions.js';

const D = '2026-12-30';

function seedYear(sys) {
  sys.createSale({ date: D, amount: 30000, payment_method: 'cash', product_name: 'مناقيش' });
  sys.createSale({ date: D, amount: 2000, payment_method: 'credit' });
  sys.createFunding({ date: D, source_name: 'دعم عائلي', amount: 1000, funding_type: 'family_support' });
  sys.createFunding({ date: D, source_name: 'قرض أخ', amount: 5000, funding_type: 'family_loan' });
  sys.createPurchase({
    date: D, supplier: 'مورد الدقيق', payment_method: 'cash',
    items: [{ item_name: 'دقيق', quantity: 10, unit_price: 1000 }],
  });
  sys.createCogsEntry({ date: D, items: [{ item_name: 'دقيق', quantity: 2 }] });
  sys.createExpense({ date: D, category: 'electricity', amount: 2000, payment_method: 'cash' });
  sys.createWithdrawal({ date: D, withdrawal_type: 'owner_personal', amount: 1000, beneficiary: 'المالك' });
  const expected = sys.getCashBalance(D);
  sys.closeCashSession({ date: D, actual_balance: expected });
}

describe('Annual reporting foundation (Phase 1)', () => {
  it('corrected P&L: gross profit is 401 - 501 and 402 is separate below gross profit', (t) => {
    const sys = makeSys(t);
    seedYear(sys);

    const pnl = sys.getAnnualReport('annual_profit_and_loss', { fiscal_year: 2026 });
    assertArabic(pnl.title_ar, 'title');
    assert.equal(pnl.fiscal_year, 2026);
    assert.deepEqual(pnl.period, { from: '2026-01-01', to: '2026-12-31' });

    // 401 = 30000 cash + 2000 credit = 32000; 501 = 2000 (2 x 1000)
    assert.equal(pnl.totals.sales_revenue, 32000);
    assert.equal(pnl.totals.cogs, 2000);
    assert.equal(pnl.totals.gross_profit, 30000, 'gross profit must be 401 - 501 only');
    assert.equal(pnl.totals.other_income, 1000, '402 is kept separate');
    assert.equal(pnl.totals.operating_expenses, 2000);
    assert.equal(pnl.totals.operating_result, 28000);
    assert.equal(pnl.totals.net_result, 29000);
    assert.equal(pnl.totals.gross_profit, pnl.totals.sales_revenue - pnl.totals.cogs);

    // Order: gross profit row comes before the 402 other-income row.
    const idx = (text) => pnl.rows.findIndex((r) => r.description.includes(text));
    assert.ok(idx('401 − 501') < idx('(402)'), '402 must appear below gross profit');
    assert.ok(idx('(402)') < idx('502–514'), '402 must be separate from operating expenses');
    assert.ok(pnl.rows.some((r) => r.code === '402'));

    // Support is not sales and loans are not income.
    assert.notEqual(pnl.totals.sales_revenue, 37000);
    assert.ok(pnl.notes_ar.includes('402'));
    assert.ok(pnl.warnings.length > 0);
    assertArabic(pnl.warnings[0], 'warning');
    assertArabic(pnl.notes_ar, 'notes');
    assert.equal(pnl.is_closed, false);
  });

  it('P&L stays visible for a closed year and excludes the year_end_close entry', (t) => {
    const sys = makeSys(t);
    seedYear(sys);
    const closed = sys.closeFiscalYear({ year: 2026 });
    assert.ok(closed.closing_journal_entry_id);

    const pnl = sys.getAnnualReport('annual_profit_and_loss', { fiscal_year: 2026 });
    assert.equal(pnl.is_closed, true);
    assert.equal(pnl.totals.sales_revenue, 32000);
    assert.equal(pnl.totals.cogs, 2000);
    assert.equal(pnl.totals.gross_profit, 30000);
    assert.equal(pnl.totals.other_income, 1000);
    assert.equal(pnl.totals.net_result, 29000);
    // After closing, ledger cumulative revenue/expense are zero.
    assert.equal(sys.getRawBalance('401', '2026-12-31'), 0);
    assertIntegrity(sys);
  });

  it('financial position includes current unclosed result and drawings as negative equity', (t) => {
    const sys = makeSys(t);
    seedYear(sys);

    const fp = sys.getAnnualReport('annual_financial_position', { fiscal_year: 2026 });
    assertArabic(fp.title_ar, 'title');
    assert.equal(fp.totals.equation_balanced, true);
    assert.equal(fp.totals.assets, fp.totals.liabilities + fp.totals.equity);
    assert.equal(fp.totals.current_result, 29000);
    assert.equal(fp.totals.retained_earnings, 0);
    assert.equal(fp.totals.liabilities, 5000, 'only the loan is a liability');

    const drawingsRow = fp.rows.find((r) => r.code === '302');
    assert.ok(drawingsRow, 'owner drawings row exists');
    assert.equal(drawingsRow.amount, -1000, 'drawings are negative equity');
    assert.ok(fp.rows.some((r) => r.code === '303'), 'retained earnings account shown separately');
    assert.ok(fp.rows.some((r) => r.description.includes('نتيجة السنة الحالية غير المقفلة')));

    // After closing, result moves into 303 and the equation still balances.
    sys.closeFiscalYear({ year: 2026 });
    const fpClosed = sys.getAnnualReport('annual_financial_position', { fiscal_year: 2026 });
    assert.equal(fpClosed.totals.equation_balanced, true);
    assert.equal(fpClosed.totals.current_result, 0);
    assert.equal(fpClosed.totals.retained_earnings, 29000);
    assert.equal(fpClosed.totals.equity, 28000, '303 29000 - drawings 1000');
  });

  it('opening balances are derived, balanced, and compared with prior closing', (t) => {
    const sys = makeSys(t);
    const first = sys.getAnnualReport('opening_balances', { fiscal_year: 2026 });
    assertArabic(first.title_ar, 'title');
    assert.equal(first.totals.balanced, true);
    assert.equal(first.totals.opening_debit, first.totals.opening_credit);
    assert.equal(first.totals.prior_exists, false);
    assert.equal(first.opening_as_of, '2025-12-31');
    assert.ok(first.sections.some((s) => s.key === 'prior_closing_comparison'));
    assert.ok(first.warnings.some((w) => w.includes('سنة مالية سابقة')));

    seedYear(sys);
    sys.closeFiscalYear({ year: 2026 });
    sys.createSale({ date: '2027-01-05', amount: 5000, payment_method: 'cash' });

    const opening2027 = sys.getAnnualReport('opening_balances', { fiscal_year: 2027 });
    assert.equal(opening2027.totals.balanced, true);
    assert.equal(opening2027.totals.prior_exists, true);
    assert.equal(opening2027.totals.prior_total_difference, 0);
    assert.equal(opening2027.opening_as_of, '2026-12-31');
    const openingRow101 = opening2027.sections[0].rows.find((r) => r.code === '101');
    assert.equal(openingRow101.debit - openingRow101.credit, sys.getCashBalance('2026-12-31'));
    const openingRow303 = opening2027.sections[0].rows.find((r) => r.code === '303');
    assert.equal(Number(openingRow303.credit), 29000);
    // No synthetic opening journal entries are created.
    const openingJournals = sys.rawDb.prepare("SELECT COUNT(*) AS c FROM journal_entries WHERE reference_type LIKE '%opening%'").get().c;
    assert.equal(Number(openingJournals), 0);
  });

  it('annual registry exposes landing page plus 19 detailed Arabic reports and read commands are read-only', (t) => {
    const sys = makeSys(t);
    seedYear(sys);
    const before = snapshotDb(sys);

    const registry = sys.getAnnualReportList();
    assert.equal(registry.landing.key, 'annual_summary');
    assert.equal(registry.landing.title_ar, 'ملخص السنة المالية');
    assert.equal(registry.detailed_count, 19);
    assert.equal(registry.reports.length, 19);
    const expectedKeys = [
      'annual_profit_and_loss', 'annual_financial_position', 'annual_trial_balance',
      'general_ledger', 'annual_cash_flow', 'statement_of_changes_in_equity', 'opening_balances',
      'annual_sales_analysis', 'annual_expense_analysis', 'annual_purchases_analysis',
      'annual_wastage_analysis', 'year_end_inventory_valuation', 'monthly_financial_trend',
      'annual_receivables', 'annual_payables_debts', 'annual_cash_reconciliation',
      'account_anomaly_review', 'year_end_checklist', 'annual_financial_ratios',
    ];
    assert.deepEqual(registry.reports.map((r) => r.key), expectedKeys);
    for (const item of registry.reports) assertArabic(item.title_ar, item.key);

    // Read-only, accountant, and owner may read annual reports.
    for (const role of ['owner', 'accountant', 'read_only']) {
      assert.equal(roleCanRun(role, 'get_annual_report_list'), true, role);
      assert.equal(roleCanRun(role, 'get_annual_report'), true, role);
      assert.equal(roleCanRun(role, 'get_annual_package'), true, role);
    }
    assert.equal(roleCanRun('read_only', 'get_annual_nonexistent'), false);

    const report = sys.getAnnualReport('annual_profit_and_loss', { fiscal_year: 2026 });
    assert.equal(report.key, 'annual_profit_and_loss');
    assert.deepEqual(snapshotDb(sys), before, 'generating annual reports must not modify accounting data');

    // Command dispatch with a real temp database and bootstrapped owner works.
    const ctx = makeTempContext(t);
    const fileSys = ctx.open();
    fileSys.createSale({ date: D, amount: 5000, payment_method: 'cash' });
    const listRes = executeCommand(ctx.path('live.sqlite'), 'get_annual_report_list');
    assert.equal(listRes.ok, true);
    assert.equal(listRes.data.detailed_count, 19);
    const repRes = executeCommand(ctx.path('live.sqlite'), 'get_annual_report', {
      key: 'annual_profit_and_loss', options: { fiscal_year: 2026 },
    });
    assert.equal(repRes.ok, true);
    assert.equal(repRes.data.totals.sales_revenue, 5000);
  });
});
