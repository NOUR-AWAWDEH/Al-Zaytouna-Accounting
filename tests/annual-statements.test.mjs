import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSys, assertArabic, assertIntegrity } from './helpers.mjs';

function seedCashFlowYear(sys) {
  sys.createSale({ date: '2026-03-15', amount: 10000, payment_method: 'cash' });
  sys.createSale({ date: '2026-03-15', amount: 3000, payment_method: 'credit' });
  sys.createFunding({ date: '2026-03-15', source_name: 'دعم', amount: 1000, funding_type: 'family_support' });
  sys.createFunding({ date: '2026-03-15', source_name: 'المالك', amount: 5000, funding_type: 'owner_capital' });
  sys.createFunding({ date: '2026-03-15', source_name: 'قرض', amount: 2000, funding_type: 'family_loan' });
  sys.createPurchase({
    date: '2026-03-15', supplier: 'مورد', payment_method: 'cash',
    items: [{ item_name: 'طحين', quantity: 4, unit_price: 1000 }],
  });
  sys.createPurchase({
    date: '2026-03-15', supplier: 'مورد آجل', payment_method: 'credit',
    items: [{ item_name: 'سكر', quantity: 1, unit_price: 1500 }],
  });
  sys.createExpense({ date: '2026-03-15', category: 'electricity', amount: 1000, payment_method: 'cash' });
  sys.createExpense({ date: '2026-03-15', category: 'water', amount: 500, payment_method: 'credit' });
  sys.createWithdrawal({ date: '2026-03-15', withdrawal_type: 'owner_personal', amount: 800, beneficiary: 'المالك' });
  sys.createWithdrawal({ date: '2026-03-15', withdrawal_type: 'family', amount: 700, beneficiary: 'أخ', recoverable: true });
  // Opening physical count closes the day with a 100 shortage.
  sys.closeCashSession({ date: '2026-03-15', actual_balance: 11400, difference_note: 'عجز اختبار' });
  sys.settleWithdrawal(sys.listWithdrawals().find((w) => w.recoverable === 1).id, { date: '2026-03-20', amount: 200 });
  // Derived late close of 03-20 (not a physical count).
  sys.closeCashSession({ date: '2026-03-20', closing_method: 'derived', difference_note: 'إغلاق تقديري اختبار' });
  // Next day sale + overage at close.
  sys.createSale({ date: '2026-04-01', amount: 1000, payment_method: 'cash' });
  sys.closeCashSession({ date: '2026-04-01', actual_balance: 12700, difference_note: 'زيادة اختبار' });
  // Bank payment (account 102) must stay outside the cash flow statement.
  const loan = sys.listLiabilities().find((l) => l.account_code === '202');
  sys.recordLiabilityPayment({ liability_id: loan.id, date: '2026-05-01', amount: 300, payment_method: 'bank' });
}

describe('Annual statements (Phase 2)', () => {
  it('annual trial balance is balanced across opening, period, closing entry and ending columns', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-03-15', amount: 10000, payment_method: 'cash' });
    sys.createFunding({ date: '2026-03-15', source_name: 'دعم', amount: 1000, funding_type: 'family_support' });
    sys.createExpense({ date: '2026-03-15', category: 'electricity', amount: 2000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2026-03-15', actual_balance: 9000 });
    sys.closeFiscalYear({ year: 2026 });

    const tb = sys.getAnnualReport('annual_trial_balance', { fiscal_year: 2026 });
    assertArabic(tb.title_ar, 'title');
    const totals = tb.totals;
    assert.equal(totals.opening_debit, totals.opening_credit);
    assert.equal(totals.period_debit, totals.period_credit);
    assert.equal(totals.closing_entry_debit, totals.closing_entry_credit);
    assert.equal(totals.ending_debit, totals.ending_credit);
    assert.equal(totals.period_debit, 13000);
    assert.equal(totals.closing_entry_debit, 11000);
    const row401 = tb.rows.find((r) => r.code === '401');
    assert.equal(row401.period_credit, 10000);
    assert.equal(row401.closing_entry_debit, 10000);
    assert.equal(row401.ending_credit, 0);
    const row303 = tb.rows.find((r) => r.code === '303');
    assert.equal(row303.closing_entry_credit, 9000);
    assert.equal(row303.ending_credit, 9000);
    assert.equal(tb.totals.balanced, true);
  });

  it('general ledger shows account index, opening, lines, running balance and closing', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-03-15', amount: 10000, payment_method: 'cash' });
    sys.createSale({ date: '2026-04-15', amount: 3000, payment_method: 'cash' });

    const gl = sys.getAnnualReport('general_ledger', { fiscal_year: 2026, account_code: '401' });
    assert.equal(gl.sections[0].key, 'account_index');
    const index401 = gl.sections[0].rows.find((r) => r.code === '401');
    assert.equal(index401.period_credit, 13000);
    assert.equal(index401.closing_balance, -13000);
    const ledger = gl.sections.find((s) => s.key === 'ledger_401');
    assert.ok(ledger);
    assert.equal(ledger.rows[0].description, 'رصيد أول الفترة');
    assert.equal(ledger.rows[0].running_balance, 0);
    assert.equal(ledger.rows.at(-1).running_balance, -13000);
    assert.equal(ledger.rows.at(-1).reference_label, 'مبيعات');
    assert.equal(ledger.totals.credit, 13000);

    // Without account filter, all accounts with movement are included.
    const allGl = sys.getAnnualReport('general_ledger', { fiscal_year: 2026 });
    assert.ok(allGl.sections.some((s) => s.key === 'ledger_101'));
    assert.ok(allGl.sections.some((s) => s.key === 'ledger_401'));
  });

  it('statement of changes in equity reconciles open and closed years with the financial position', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-03-15', amount: 30000, payment_method: 'cash' });
    sys.createFunding({ date: '2026-03-15', source_name: 'المالك', amount: 5000, funding_type: 'owner_capital' });
    sys.createExpense({ date: '2026-03-15', category: 'rent', amount: 2000, payment_method: 'cash' });
    sys.createWithdrawal({ date: '2026-03-15', withdrawal_type: 'owner_personal', amount: 1000, beneficiary: 'المالك' });

    const openEq = sys.getAnnualReport('statement_of_changes_in_equity', { fiscal_year: 2026 });
    assert.equal(openEq.totals.reconciled, true);
    assert.equal(openEq.totals.opening_equity, 0);
    assert.equal(openEq.totals.capital_additions, 5000);
    assert.equal(openEq.totals.total_drawings, 1000);
    assert.equal(openEq.totals.net_result, 28000);
    assert.equal(openEq.totals.closing_equity, 32000);
    const synthetic = openEq.sections[0].rows.find((r) => r.description.includes('نتيجة السنة الحالية'));
    assert.ok(synthetic);
    assert.equal(synthetic.closing_balance, 28000);

    sys.closeCashSession({ date: '2026-03-15', actual_balance: sys.getCashBalance('2026-03-15') });
    sys.closeFiscalYear({ year: 2026 });
    const closedEq = sys.getAnnualReport('statement_of_changes_in_equity', { fiscal_year: 2026 });
    assert.equal(closedEq.totals.reconciled, true);
    assert.equal(closedEq.totals.closing_equity, 32000);
    assert.equal(closedEq.sections[0].rows.some((r) => r.description.includes('نتيجة السنة الحالية')), false);
    const row303 = closedEq.sections[0].rows.find((r) => r.code === '303');
    assert.equal(row303.closing_transfer, 28000);
    assert.equal(row303.closing_balance, 28000);
  });

  it('annual cash flow separates actual flows from cash_session adjustments and reconciles physical/derived cash', (t) => {
    const sys = makeSys(t);
    seedCashFlowYear(sys);

    const cf = sys.getAnnualReport('annual_cash_flow', { fiscal_year: 2026 });
    assertArabic(cf.title_ar, 'title');

    // Actual flows exclude credit transactions and cash_session reconciliation entries.
    assert.equal(cf.totals.operating_inflow, 12000, '11000 cash sales + 1000 support only');
    assert.equal(cf.totals.operating_outflow, 5000, '4000 purchase + 1000 expense');
    assert.equal(cf.totals.operating_net, 7000);
    const supportRow = cf.sections[0].rows.find((r) => r.key === 'operating_support');
    assert.equal(supportRow.inflow, 1000, 'cash overage (402 via cash_session) must not enter operating support');

    assert.equal(cf.totals.investing_inflow, 200);
    assert.equal(cf.totals.investing_outflow, 700);
    assert.equal(cf.totals.investing_net, -500);
    assert.equal(cf.totals.financing_inflow, 7000);
    assert.equal(cf.totals.financing_outflow, 800);
    assert.equal(cf.totals.financing_net, 6200);
    assert.equal(cf.totals.net_actual_cash_flow, 12700);

    // Reconciliation adjustments are separate: 100 shortage + 100 overage = 0 net.
    assert.equal(cf.totals.adjustment_out, 100);
    assert.equal(cf.totals.adjustment_in, 100);
    assert.equal(cf.totals.net_reconciliation_adjustments, 0);
    const adjSection = cf.sections.find((s) => s.key === 'cash_reconciliation_adjustments');
    assert.ok(adjSection);
    assert.equal(adjSection.totals.adjustment_out, 100);
    assert.equal(adjSection.totals.adjustment_in, 100);
    assert.ok(adjSection.notes_ar.includes('ليست'));
    // The overage is not in the operating rows.
    assert.equal(cf.sections[0].rows.reduce((s, r) => s + r.inflow, 0), 12000);

    // Ledger reconciliation ties opening + actual + adjustments to ledger closing.
    assert.equal(cf.totals.opening_ledger_cash, 0);
    assert.equal(cf.totals.closing_ledger_cash, 12700);
    assert.equal(cf.totals.net_change_in_ledger_cash, 12700);
    assert.equal(cf.totals.ledger_difference, 0);
    assert.equal(sys.getCashBalance('2026-12-31'), 12700);

    // Physical count bridge: latest counted session is 2026-04-01 (12700).
    assert.equal(cf.totals.counted_balance, 12700);
    assert.equal(cf.totals.count_date, '2026-04-01');
    assert.equal(cf.totals.bridge_residual, 0);
    const physical = cf.sections.find((s) => s.key === 'physical_cash_reconciliation');
    assert.ok(physical);
    const derivedRow = physical.rows.find((r) => r.description.includes('تقديري غير موثق بالعدّ'));
    assert.ok(derivedRow, 'derived closing shown separately');
    assert.equal(derivedRow.amount, 11600);
    assert.equal(derivedRow.date, '2026-03-20');
    assert.ok(physical.notes_ar.includes('قبل نهاية السنة'));
    assert.ok(cf.warnings.some((w) => w.includes('تقديرية')));

    // Bank memo/warning: bank movement excluded from the statement.
    assert.equal(cf.totals.bank_outflow, 300);
    assert.ok(cf.sections.some((s) => s.key === 'bank_memo'));
    assert.ok(cf.warnings.some((w) => w.includes('البنك')));

    // Existing detailed cash_flow report remains separate and includes cash_session lines.
    const detailed = sys.getReport('cash_flow', { fiscal_year: 2026 });
    assert.equal(detailed.title_ar, 'تقرير تدفق النقدية');
    assert.notEqual(detailed.title_ar, cf.title_ar);
    assert.ok(detailed.rows.some((r) => r.type === 'cash_session'));
  });

  it('handles no physical cash count without fabricating a counted balance', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-06-01', amount: 4000, payment_method: 'cash' });
    const cf = sys.getAnnualReport('annual_cash_flow', { fiscal_year: 2026 });
    assert.equal(cf.totals.counted_balance, null);
    assert.equal(cf.totals.count_date, null);
    assert.equal(cf.totals.bridge_residual, null);
    assert.equal(cf.totals.closing_ledger_cash, 4000);
    assert.equal(cf.totals.ledger_difference, 0);
    const physical = cf.sections.find((s) => s.key === 'physical_cash_reconciliation');
    assert.ok(physical.rows.some((r) => r.description.includes('لا يوجد جرد نقدي فعلي')));
    assert.ok(cf.warnings.some((w) => w.includes('لا يوجد جرد نقدي فعلي')));
    assert.equal(physical.rows.some((r) => r.description.includes('المبلغ المعدود')), false);
  });

  it('physical bridge includes actual and adjustment movements between prior-year count and year-end', (t) => {
    const sys = makeSys(t);
    sys.updateSettings({ accounting_start_date: '2025-12-01' });
    sys.createSale({ date: '2025-12-20', amount: 5000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2025-12-20', actual_balance: 4000, difference_note: 'عجز 2025' });
    // 2026 actual and adjustment movements after the prior-year count.
    sys.createSale({ date: '2026-02-01', amount: 3000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2026-02-01', actual_balance: 7100, difference_note: 'زيادة 2026' });
    const cf = sys.getAnnualReport('annual_cash_flow', { fiscal_year: 2026 });
    assert.equal(cf.totals.opening_ledger_cash, 4000);
    assert.equal(cf.totals.closing_ledger_cash, 7100);
    assert.equal(cf.totals.counted_balance, 7100);
    assert.equal(cf.totals.count_date, '2026-02-01');
    assert.equal(cf.totals.bridge_residual, 0);
    assert.equal(cf.totals.operating_inflow, 3000, 'prior-year movements are not in 2026 actual flows');
    assert.equal(cf.totals.adjustment_in, 100);
    assertIntegrity(sys);
  });
});
