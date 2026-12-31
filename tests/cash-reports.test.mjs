import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSys, assertArabic, throwsCode, creditBalance, activeJournalEntries, assertSingleJournal, assertIntegrity, reportToCsv,
} from './helpers.mjs';

describe('10. Cash management', () => {
  it('getCashPreview derives opening/receipts/payments/withdrawals from cash_movements; zero-difference close succeeds', (t) => {
    const sys = makeSys(t);
    const date = '2027-01-15';
    sys.createSale({ date, amount: 50000, payment_method: 'cash' });
    sys.createSale({ date, amount: 10000, payment_method: 'credit' });
    sys.createPurchase({ date, payment_method: 'cash', items: [{ item_name: 'أ', quantity: 1, unit_price: 12000 }] });
    sys.createPurchase({ date, payment_method: 'credit', items: [{ item_name: 'ب', quantity: 1, unit_price: 8000 }] });
    sys.createExpense({ date, category: 'electricity', amount: 5000, payment_method: 'cash' });
    sys.createExpense({ date, category: 'water', amount: 3000, payment_method: 'credit' });
    sys.createWithdrawal({ date, withdrawal_type: 'owner_personal', amount: 7000 });
    const loan = sys.createFunding({ date, amount: 20000, funding_type: 'family_loan' });
    const loanLiab = sys.listLiabilities().find((l) => l.source_type === 'funding' && l.source_id === loan.id);
    sys.recordLiabilityPayment({ liability_id: loanLiab.id, date, amount: 4000, payment_method: 'cash' });

    const preview = sys.getCashPreview(date);
    assert.equal(preview.session_date, date);
    assert.equal(preview.opening_balance, 0);
    assert.equal(preview.cash_receipts, 70000); // 50000 sale + 20000 loan; credit sale excluded
    assert.equal(preview.cash_payments, 21000); // 12000 purchase + 5000 expense + 4000 debt payment
    assert.equal(preview.withdrawals, 7000);
    assert.equal(preview.expected_closing_balance, 42000);
    assert.equal(preview.already_closed, false);
    assert.equal(preview.movements.length, sys.listCashMovements({ from: date, to: date }).length);
    assert.equal(preview.movements.length, 6);
    assert.ok(preview.movements.every((m) => m.reference_type !== 'sale' || m.amount !== 10000));

    const closed = sys.closeCashSession({ date, actual_balance: 42000 });
    assert.equal(closed.difference, 0);
    assert.equal(closed.expected_closing_balance, 42000);
    assert.equal(closed.actual_closing_balance, 42000);
    assert.equal(activeJournalEntries(sys, 'cash_session', closed.id).length, 0);
    assert.equal(sys.getCashBalance(), 42000);
    assert.equal(sys.listCashSessions().length, 1);
    assert.equal(sys.getCashPreview(date).already_closed, true);
    assertIntegrity(sys);
  });

  it('non-zero difference requires difference_note (atomic rejection); shortage reduces ledger cash to actual', (t) => {
    const sys = makeSys(t);
    const date = '2027-02-01';
    sys.createSale({ date, amount: 10000, payment_method: 'cash' });

    throwsCode(() => sys.closeCashSession({ date, actual_balance: 9000 }), 'CASH_DIFFERENCE_NOTE_REQUIRED');
    throwsCode(() => sys.closeCashSession({ date, actual_balance: 9000, difference_note: '   ' }), 'CASH_DIFFERENCE_NOTE_REQUIRED');
    assert.equal(sys.listCashSessions().length, 0);
    assert.equal(sys.getCashBalance(), 10000, 'failed close rolls back cleanly');

    const closed = sys.closeCashSession({ date, actual_balance: 9000, difference_note: 'عجز في الصندوق' });
    assert.equal(closed.expected_closing_balance, 10000);
    assert.equal(closed.actual_closing_balance, 9000);
    assert.equal(closed.difference, 1000);
    assert.equal(sys.getCashBalance(date), 9000, 'ledger cash reduced to physical actual');
    assert.equal(sys.getRawBalance('5131', date), 1000, 'shortage posted to cash shortage account');
    assertSingleJournal(sys, 'cash_session', closed.id, [{ accountCode: '5131', debit: 1000 }, { accountCode: '101', credit: 1000 }]);
    assertIntegrity(sys);
  });

  it('overage increases ledger cash to actual and next-day preview opening matches prior actual', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2027-02-01', amount: 10000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2027-02-01', actual_balance: 9000, difference_note: 'عجز' });

    sys.createSale({ date: '2027-02-02', amount: 5000, payment_method: 'cash' });
    const preview2 = sys.getCashPreview('2027-02-02');
    assert.equal(preview2.opening_balance, 9000);
    assert.equal(preview2.cash_receipts, 5000);
    assert.equal(preview2.expected_closing_balance, 14000);

    const closed2 = sys.closeCashSession({ date: '2027-02-02', actual_balance: 15500, difference_note: 'زيادة نقدية' });
    assert.equal(closed2.difference, -1500);
    assert.equal(sys.getCashBalance('2027-02-02'), 15500, 'overage increases ledger cash to actual');
    assert.equal(creditBalance(sys, '402', '2027-02-02'), 1500);
    assertSingleJournal(sys, 'cash_session', closed2.id, [{ accountCode: '101', debit: 1500 }, { accountCode: '402', credit: 1500 }]);

    const preview3 = sys.getCashPreview('2027-02-03');
    assert.equal(preview3.opening_balance, 15500);
    assert.equal(preview3.expected_closing_balance, 15500);
    assertIntegrity(sys);
  });

  it('cannot close same day twice or create/edit/void/pay transactions on or before closed session date', (t) => {
    const sys = makeSys(t);
    const s1 = sys.createSale({ date: '2027-01-09', amount: 10000, payment_method: 'cash' });
    const s2 = sys.createSale({ date: '2027-01-10', amount: 5000, payment_method: 'cash' });
    const pOld = sys.createPurchase({ date: '2027-01-09', payment_method: 'cash', items: [{ item_name: 'ق', quantity: 1, unit_price: 1000 }] });
    sys.closeCashSession({ date: '2027-01-10', actual_balance: sys.getCashPreview('2027-01-10').expected_closing_balance, allow_skipped_days: true });

    throwsCode(() => sys.closeCashSession({ date: '2027-01-10', actual_balance: sys.getCashBalance() }), 'SESSION_ALREADY_CLOSED');
    throwsCode(() => sys.createSale({ date: '2027-01-10', amount: 1000, payment_method: 'cash' }), 'PERIOD_CLOSED');
    throwsCode(() => sys.createSale({ date: '2027-01-05', amount: 1000, payment_method: 'cash' }), 'PERIOD_CLOSED');
    throwsCode(() => sys.createExpense({ date: '2027-01-10', category: 'rent', amount: 500 }), 'PERIOD_CLOSED');
    throwsCode(() => sys.createFunding({ date: '2027-01-10', amount: 500, funding_type: 'owner_capital' }), 'PERIOD_CLOSED');
    throwsCode(() => sys.updateSale(s1.id, { amount: 11000 }), 'PERIOD_CLOSED');
    throwsCode(() => sys.voidSale(s2.id), 'PERIOD_CLOSED');
    throwsCode(() => sys.updatePurchase(pOld.id, { total_amount: 1200, items: [{ item_name: 'ق', quantity: 1, unit_price: 1200 }] }), 'PERIOD_CLOSED');

    // Transactions after the closed period are allowed, payments dated inside are not.
    const liab = sys.createLiability({ creditor_name: 'م', debt_type: 'other', amount: 3000, date: '2027-01-11' });
    throwsCode(() => sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-10', amount: 500 }), 'PERIOD_CLOSED');
    sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-11', amount: 500 });
    assert.equal(sys.listSales().length, 2);
    assertIntegrity(sys);
  });
});

describe('11. Reports and Dashboard', () => {
  function seedRichData(sys) {
    sys.createSale({ date: '2027-01-10', amount: 10000, payment_method: 'cash', notes: 'نقدي' });
    sys.createSale({ date: '2027-01-11', amount: 5000, payment_method: 'credit', notes: 'آجل' });
    sys.createPurchase({ date: '2027-01-12', supplier: 'مورد ز', payment_method: 'cash', notes: 'فاتورة "أ", دفعة', items: [{ item_name: 'دقيق', quantity: 5, unit_price: 1000 }] });
    sys.createExpense({ date: '2027-01-13', category: 'gas', amount: 2000, payment_method: 'cash', description: 'اسطوانة غاز' });
    sys.createWithdrawal({ date: '2027-01-14', withdrawal_type: 'owner_personal', amount: 1500, beneficiary: 'المالك' });
    sys.createWithdrawal({ date: '2027-01-14', withdrawal_type: 'family', amount: 2500, beneficiary: 'العائلة', recoverable: 1 });
    sys.createFunding({ date: '2027-01-15', source_name: 'الأخ', amount: 12000, funding_type: 'family_loan' });
    const liab = sys.createLiability({ creditor_name: 'دائن س', debt_type: 'other', amount: 8000, date: '2027-01-16' });
    sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-17', amount: 3000 });
    sys.closeCashSession({ date: '2027-01-31', actual_balance: sys.getCashPreview('2027-01-31').expected_closing_balance, allow_skipped_days: true });
    sys.createSale({ date: '2027-02-10', amount: 7000, payment_method: 'cash', notes: 'فبراير' });
  }

  it('all 17 reports generate without error for preset year and custom and return Arabic structure', (t) => {
    const sys = makeSys(t);
    seedRichData(sys);
    assert.equal(sys.REPORT_LIST.length, 17);
    assert.equal(new Set(sys.REPORT_LIST.map((r) => r.key)).size, 17);
    for (const r of sys.REPORT_LIST) assertArabic(r.title_ar);

    const cases = [
      [{ preset: 'year', today: '2027-03-15' }, { from: '2027-01-01', to: '2027-03-15' }],
      [{ preset: 'custom', from: '2027-01-01', to: '2027-12-31' }, { from: '2027-01-01', to: '2027-12-31' }],
    ];
    for (const [options, expectedPeriod] of cases) {
      const all = sys.getAllReports(options);
      assert.equal(all.length, 17);
      assert.deepEqual(sys.resolveDateRange(options), expectedPeriod);
      all.forEach((rep, i) => {
        assert.equal(rep.key, sys.REPORT_LIST[i].key);
        assertArabic(rep.title_ar);
        assert.ok(Array.isArray(rep.columns) && rep.columns.length >= 2);
        assert.ok(Array.isArray(rep.rows));
        assert.equal(typeof rep.totals, 'object');
        assert.deepEqual(rep.period, expectedPeriod);
        assert.deepEqual(sys.getReport(rep.key, options), rep);
      });
      const expectedSales = Number(sys.rawDb.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM sales WHERE is_voided = 0 AND sale_date >= ? AND sale_date <= ?').get(expectedPeriod.from, expectedPeriod.to).s);
      const dailySales = sys.getReport('daily_sales', options);
      assert.equal(dailySales.totals.amount, expectedSales);
      assert.ok(expectedSales > 0);
    }
    assert.deepEqual(sys.resolveDateRange({ preset: 'today', today: '2027-03-15' }), { from: '2027-03-15', to: '2027-03-15' });
    assert.deepEqual(sys.resolveDateRange({ preset: 'month', today: '2027-03-15' }), { from: '2027-03-01', to: '2027-03-15' });
    assertIntegrity(sys);
  });

  it('dashboard figures match independent DB calculations for the requested date', (t) => {
    const sys = makeSys(t);
    const date = '2027-02-10';
    sys.createSale({ date: '2027-02-09', amount: 10000, payment_method: 'cash' });
    sys.createWithdrawal({ date: '2027-02-09', withdrawal_type: 'owner_personal', amount: 2000 });

    sys.createSale({ date, amount: 15000, payment_method: 'cash' });
    sys.createSale({ date, amount: 5000, payment_method: 'credit' });
    sys.createPurchase({ date, payment_method: 'cash', items: [{ item_name: 'أ', quantity: 1, unit_price: 4000 }] });
    sys.createPurchase({ date, supplier: 'مورد د', payment_method: 'credit', items: [{ item_name: 'ب', quantity: 1, unit_price: 3000 }] });
    sys.createExpense({ date, category: 'electricity', amount: 2500, payment_method: 'cash' });
    sys.createExpense({ date, category: 'water', amount: 1000, payment_method: 'credit', description: 'مياه' });
    sys.createWithdrawal({ date, withdrawal_type: 'owner_personal', amount: 1200 });
    sys.createWithdrawal({ date, withdrawal_type: 'family', amount: 800 });
    sys.createFunding({ date, source_name: 'المالك', amount: 20000, funding_type: 'owner_capital' });
    sys.createFunding({ date, source_name: 'قرض العم', amount: 10000, funding_type: 'family_loan' });
    const creditPurchaseLiab = sys.listLiabilities({ creditor: 'مورد د' })[0];
    sys.recordLiabilityPayment({ liability_id: creditPurchaseLiab.id, date, amount: 1000 });

    const db = sys.rawDb;
    const todaySales = Number(db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM sales WHERE is_voided=0 AND sale_date = ?').get(date).s);
    const expectedCash = Number(db.prepare(`SELECT COALESCE(SUM(jl.debit - jl.credit),0) AS b FROM journal_entry_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id AND je.is_voided = 0
      WHERE jl.account_code = '101' AND je.entry_date <= ?`).get(date).b);
    const liabRemaining = Number(db.prepare('SELECT COALESCE(SUM(remaining_balance),0) AS s FROM liabilities WHERE is_voided = 0').get().s);
    const ownerW = Number(db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM withdrawals WHERE is_voided=0 AND withdrawal_type='owner_personal'").get().s);
    const familyW = Number(db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM withdrawals WHERE is_voided=0 AND withdrawal_type='family'").get().s);
    const pnlRows = db.prepare(`SELECT a.type, COALESCE(SUM(jl.debit - jl.credit),0) AS bal
      FROM journal_entry_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id AND je.is_voided = 0
      JOIN accounts a ON a.code = jl.account_code
      WHERE je.entry_date <= ? AND a.type IN ('revenue','expense') GROUP BY a.type`).all(date);
    const revenueBal = Number(pnlRows.find((r) => r.type === 'revenue')?.bal ?? 0);
    const expenseBal = Number(pnlRows.find((r) => r.type === 'expense')?.bal ?? 0);
    const revenue = -revenueBal;
    const expenses = expenseBal;

    const dash = sys.getDashboard(date);
    assert.equal(dash.date, date);
    assert.equal(dash.today_sales, todaySales);
    assert.equal(dash.today_sales, 20000);
    assert.equal(dash.today_cash_sales, 15000);
    assert.equal(dash.today_credit_sales, 5000);
    assert.equal(dash.expected_cash_balance, expectedCash);
    assert.equal(dash.expected_cash_balance, sys.getCashBalance(date));
    assert.equal(dash.total_liabilities, liabRemaining);
    assert.equal(dash.total_liabilities, sys.liabilitiesSummary().remaining_balance);
    assert.equal(dash.total_personal_withdrawals, ownerW);
    assert.equal(dash.total_family_withdrawals, familyW);
    assert.equal(dash.profit_and_loss.revenue, revenue);
    assert.equal(dash.profit_and_loss.expenses, expenses);
    assert.equal(dash.profit_and_loss.net, revenue - expenses);
    assertArabic(dash.profit_accuracy_note_ar);
    assertIntegrity(sys);
  });

  it('P&L notes explain COGS limitation and financial_position equation_balanced is true', (t) => {
    const sys = makeSys(t);
    seedRichData(sys);
    // Add an edited and a voided transaction plus an adjusted cash close for non-trivial balances.
    const extra = sys.createSale({ date: '2027-02-11', amount: 4000, payment_method: 'cash' });
    sys.updateSale(extra.id, { amount: 6500, payment_method: 'credit' });
    const toVoid = sys.createExpense({ date: '2027-02-12', category: 'cleaning', amount: 900, payment_method: 'cash' });
    sys.voidExpense(toVoid.id);

    const options = { preset: 'custom', from: '2027-01-01', to: '2027-12-31' };
    const pl = sys.getReport('profit_and_loss', options);
    assert.match(pl.notes_ar, /تكلفة البضاعة المباعة/);
    assert.match(pl.notes_ar, /501|الاستهلاك/);
    assert.equal(pl.totals.net, pl.totals.revenue - pl.totals.expenses);

    const fp = sys.getReport('financial_position', options);
    assert.equal(fp.totals.equation_balanced, true);
    assert.equal(fp.totals.assets, fp.totals.liabilities + fp.totals.equity + fp.totals.net_income);
    assert.equal(fp.totals.cash, sys.getCashBalance('2027-12-31'));

    const sums = sys.rawDb.prepare(`SELECT a.type, COALESCE(SUM(jl.debit - jl.credit),0) AS bal
      FROM journal_entry_lines jl JOIN journal_entries je ON je.id = jl.entry_id AND je.is_voided = 0
      JOIN accounts a ON a.code = jl.account_code
      WHERE je.entry_date <= ? GROUP BY a.type`).all('2027-12-31');
    const byType = Object.fromEntries(sums.map((r) => [r.type, Number(r.bal)]));
    assert.equal(fp.totals.assets, byType.asset ?? 0);
    assert.equal(fp.totals.liabilities, -(byType.liability ?? 0));
    assert.equal(fp.totals.equity, -(byType.equity ?? 0));
    assertIntegrity(sys);
  });

  it('cash flow report contains cash movements and reportToCsv emits UTF-8 BOM and Arabic headers', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2027-03-01', amount: 20000, payment_method: 'cash' });
    sys.createSale({ date: '2027-03-01', amount: 9000, payment_method: 'credit' });
    sys.createExpense({ date: '2027-03-02', category: 'rent', amount: 3000, payment_method: 'cash' });
    sys.createWithdrawal({ date: '2027-03-03', withdrawal_type: 'owner_personal', amount: 2000 });
    sys.createFunding({ date: '2027-03-04', source_name: 'دعم', amount: 5000, funding_type: 'family_support' });
    sys.createPurchase({ date: '2027-03-05', supplier: 'مورد', payment_method: 'cash', notes: 'فاتورة "ب", خاصة', items: [{ item_name: 'سكر', quantity: 2, unit_price: 1000 }] });

    const options = { preset: 'custom', from: '2027-03-01', to: '2027-03-31' };
    const cf = sys.getReport('cash_flow', options);
    const dbMovements = sys.rawDb.prepare('SELECT * FROM cash_movements WHERE entry_date >= ? AND entry_date <= ? ORDER BY entry_date, entry_id').all(options.from, options.to);
    assert.equal(cf.rows.length, dbMovements.length);
    assert.ok(cf.rows.length >= 5);
    assert.equal(cf.totals.cash_in, dbMovements.filter((m) => m.direction === 'in').reduce((s, m) => s + Number(m.amount), 0));
    assert.equal(cf.totals.cash_out, dbMovements.filter((m) => m.direction === 'out').reduce((s, m) => s + Number(m.amount), 0));
    assert.equal(cf.rows.filter((r) => r.type === 'sale').length, 1, 'credit sale excluded from cash flow');
    assert.equal(cf.rows.at(-1).balance, sys.getCashBalance(options.to));

    const csv = reportToCsv(sys.getReport('daily_sales', options));
    assert.equal(csv.charCodeAt(0), 0xfeff, 'starts with Unicode BOM');
    assert.deepEqual([...Buffer.from(csv, 'utf8').subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM bytes EF BB BF');
    const lines = csv.split('\r\n');
    assert.match(lines[0], /تقرير المبيعات/);
    assert.match(lines[1], /التاريخ/);
    assert.match(lines[1], /المبلغ/);
    assert.ok(lines.length >= 4);

    const purchaseCsv = reportToCsv(sys.getReport('purchases', options));
    assert.ok(purchaseCsv.includes('"فاتورة ""ب"", خاصة"'), 'quotes and commas escaped properly in CSV');
    assertIntegrity(sys);
  });
});
