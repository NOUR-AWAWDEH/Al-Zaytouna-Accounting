import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSys, makeTempContext, throwsCode, creditBalance, activeJournalEntries, assertSingleJournal, assertIntegrity,
} from './helpers.mjs';

describe('6. Expenses', () => {
  const CATEGORIES = [
    ['electricity', '503'], ['firewood', '504'], ['water', '505'], ['cleaning', '508'],
    ['maintenance', '507'], ['transportation', '509'], ['marketing', '510'], ['rent', '511'],
    ['gas', '512'], ['packaging', '506'], ['salaries', '502'], ['other', '513'],
  ];

  it('maps all 12 categories to their accounts and cash expenses decrease cash', (t) => {
    const sys = makeSys(t);
    let expectedTotal = 0;
    CATEGORIES.forEach(([category, code], i) => {
      const amount = (i + 1) * 1000;
      expectedTotal += amount;
      const exp = sys.createExpense({ date: '2027-01-06', category, amount, payment_method: 'cash', description: category });
      assertSingleJournal(sys, 'expense', exp.id, [{ accountCode: code, debit: amount }, { accountCode: '101', credit: amount }]);
      assert.equal(sys.getRawBalance(code), amount, `${category} maps to account ${code}`);
    });

    assert.equal(sys.getCashBalance(), -expectedTotal);
    assert.equal(expectedTotal, 78000);
    assert.deepEqual(sys.expensesSummary(), {
      count: 12, total: 78000, cash_total: 78000, credit_total: 0,
    });
    throwsCode(() => sys.createExpense({ date: '2027-01-06', category: 'invalid_cat', amount: 1000 }), 'INVALID_CATEGORY');
    assertIntegrity(sys);
  });

  it('migrates legacy expense CHECK constraints to allow salaries and maps salaries to 502 wages', (t) => {
    const ctx = makeTempContext(t);
    const sys = ctx.open('legacy-expenses.sqlite');
    const oldExpense = sys.createExpense({
      date: '2027-01-06', category: 'electricity', amount: 5000, payment_method: 'cash', description: 'كهرباء قديمة',
    });
    const oldRow = sys.rawDb.prepare('SELECT * FROM expenses WHERE id = ?').get(oldExpense.id);
    const oldCols = Object.keys(oldRow);
    // Recreate the legacy expenses table with the old CHECK list (without salaries).
    sys.rawDb.exec('DROP TABLE expenses');
    sys.rawDb.exec(`CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN (
        'electricity', 'firewood', 'water', 'cleaning', 'maintenance',
        'transportation', 'marketing', 'rent', 'gas', 'packaging', 'other'
      )),
      amount INTEGER NOT NULL CHECK (amount > 0),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'credit')),
      description TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
      void_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    sys.rawDb.prepare(`INSERT INTO expenses (${oldCols.join(', ')})
      VALUES (${oldCols.map(() => '?').join(', ')})`).run(...oldCols.map((c) => oldRow[c]));
    sys.close();

    const reopened = ctx.open('legacy-expenses.sqlite');
    // Existing legacy data preserved.
    const preserved = reopened.listExpenses({});
    assert.equal(preserved.length, 1);
    assert.equal(preserved[0].category, 'electricity');
    assert.equal(preserved[0].amount, 5000);

    // New salaries category now allowed and posted to 502 Wages.
    const salary = reopened.createExpense({
      date: '2027-01-07', category: 'salaries', amount: 20000, payment_method: 'cash', description: 'راتب عامل',
    });
    assertSingleJournal(reopened, 'expense', salary.id, [
      { accountCode: '502', debit: 20000 }, { accountCode: '101', credit: 20000 },
    ]);
    assert.equal(reopened.getRawBalance('502'), 20000);
    assert.equal(reopened.getCashBalance(), -25000);
    assertIntegrity(reopened);
  });

  it('credit expense leaves cash unchanged and creates an accrued liability; void reverses everything', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2027-01-06', amount: 20000, payment_method: 'cash' });
    const exp = sys.createExpense({
      date: '2027-01-07', category: 'rent', amount: 12000, payment_method: 'credit', description: 'إيجار المحل',
    });
    assert.equal(sys.getCashBalance(), 20000, 'credit expense does not touch cash');
    assert.equal(sys.getRawBalance('511'), 12000);
    assert.equal(sys.getRawBalance('104'), 0, 'expense is separate from inventory');

    const liabs = sys.listLiabilities();
    assert.equal(liabs.length, 1);
    const liab = liabs[0];
    assert.equal(liab.debt_type, 'accrued_expense');
    assert.equal(liab.source_type, 'expense');
    assert.equal(liab.source_id, exp.id);
    assert.equal(liab.original_amount, 12000);
    assert.equal(liab.remaining_balance, 12000);
    assert.equal(sys.liabilitiesSummary().remaining_balance, 12000);
    assert.equal(creditBalance(sys, '201') + creditBalance(sys, '2011'), 12000);
    assert.deepEqual(sys.expensesSummary(), { count: 1, total: 12000, cash_total: 0, credit_total: 12000 });

    // Edit credit -> cash voids liability and moves credit to cash account.
    sys.updateExpense(exp.id, { payment_method: 'cash' });
    assert.equal(sys.listLiabilities().length, 0);
    assert.equal(sys.getCashBalance(), 8000);
    assertSingleJournal(sys, 'expense', exp.id, [{ accountCode: '511', debit: 12000 }, { accountCode: '101', credit: 12000 }]);

    sys.voidExpense(exp.id, 'إلغاء المصروف');
    assert.equal(sys.getCashBalance(), 20000);
    assert.equal(sys.getRawBalance('511'), 0);
    assert.equal(sys.listLiabilities().length, 0);
    assert.equal(sys.liabilitiesSummary().remaining_balance, 0);
    assert.equal(activeJournalEntries(sys, 'expense', exp.id).length, 0);
    assert.equal(sys.expensesSummary().total, 0);
    assertIntegrity(sys);
  });
});

describe('7. Funding and financial support', () => {
  it('family_loan of 100 NIS (10000 agorots) is Dr 101 / Cr 202 plus a liability, never sales revenue', (t) => {
    const sys = makeSys(t);
    const f = sys.createFunding({
      date: '2027-01-03', source_name: 'الأخ أحمد', amount: 10000, funding_type: 'family_loan', repayable: 1,
    });
    assert.equal(f.repayable, 1);
    assertSingleJournal(sys, 'funding', f.id, [{ accountCode: '101', debit: 10000 }, { accountCode: '202', credit: 10000 }]);
    assert.equal(sys.getCashBalance(), 10000);
    assert.equal(creditBalance(sys, '202'), 10000, 'loans payable credited once');
    assert.equal(creditBalance(sys, '401'), 0, 'loan is not sales revenue');
    assert.equal(sys.getRawBalance('301'), 0, 'loan is not owner capital');

    const liabs = sys.listLiabilities();
    assert.equal(liabs.length, 1);
    assert.equal(liabs[0].original_amount, 10000);
    assert.equal(liabs[0].remaining_balance, 10000);
    assert.equal(liabs[0].source_type, 'funding');
    assert.equal(liabs[0].source_id, f.id);
    assert.equal(liabs[0].account_code, '202');
    assert.deepEqual(sys.fundingSummary(), { count: 1, total: 10000, repayable_total: 10000, non_repayable_total: 0 });
    assertIntegrity(sys);
  });

  it('rejects repayable mismatches; owner_capital credits 301; family_support credits 402 not 401', (t) => {
    const sys = makeSys(t);
    throwsCode(() => sys.createFunding({ date: '2027-01-03', amount: 5000, funding_type: 'family_loan', repayable: 0 }), 'REPAYABLE_MISMATCH');
    throwsCode(() => sys.createFunding({ date: '2027-01-03', amount: 5000, funding_type: 'other_loan', repayable: 0 }), 'REPAYABLE_MISMATCH');
    throwsCode(() => sys.createFunding({ date: '2027-01-03', amount: 5000, funding_type: 'family_support', repayable: 1 }), 'REPAYABLE_MISMATCH');
    throwsCode(() => sys.createFunding({ date: '2027-01-03', amount: 5000, funding_type: 'owner_capital', repayable: 1 }), 'REPAYABLE_MISMATCH');
    assert.equal(sys.listFunding().length, 0);
    assert.equal(sys.getCashBalance(), 0);

    const cap = sys.createFunding({ date: '2027-01-03', source_name: 'المالك', amount: 50000, funding_type: 'owner_capital' });
    assertSingleJournal(sys, 'funding', cap.id, [{ accountCode: '101', debit: 50000 }, { accountCode: '301', credit: 50000 }]);
    assert.equal(creditBalance(sys, '301'), 50000);

    const support = sys.createFunding({ date: '2027-01-04', source_name: 'دعم العائلة', amount: 7500, funding_type: 'family_support', repayable: 0 });
    assertSingleJournal(sys, 'funding', support.id, [{ accountCode: '101', debit: 7500 }, { accountCode: '402', credit: 7500 }]);
    assert.equal(creditBalance(sys, '402'), 7500);
    assert.equal(creditBalance(sys, '401'), 0, 'non-repayable support is not sales revenue 401');
    assert.equal(creditBalance(sys, '202'), 0);
    assert.equal(sys.listLiabilities().length, 0, 'non-repayable funding creates no liability');
    assert.equal(sys.getCashBalance(), 57500);
    assert.deepEqual(sys.fundingSummary(), { count: 2, total: 57500, repayable_total: 0, non_repayable_total: 57500 });
    assertIntegrity(sys);
  });
});

describe('8. Withdrawals', () => {
  it('owner/family/other withdrawals debit 302/3021/3022 and report separate summary totals', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2027-01-05', amount: 50000, payment_method: 'cash' });
    const w1 = sys.createWithdrawal({ date: '2027-01-06', withdrawal_type: 'owner_personal', amount: 3000, recoverable: 0 });
    const w2 = sys.createWithdrawal({ date: '2027-01-06', withdrawal_type: 'family', amount: 2000, recoverable: 0 });
    const w3 = sys.createWithdrawal({ date: '2027-01-06', withdrawal_type: 'other', amount: 1500, recoverable: 0 });

    assertSingleJournal(sys, 'withdrawal', w1.id, [{ accountCode: '302', debit: 3000 }, { accountCode: '101', credit: 3000 }]);
    assertSingleJournal(sys, 'withdrawal', w2.id, [{ accountCode: '3021', debit: 2000 }, { accountCode: '101', credit: 2000 }]);
    assertSingleJournal(sys, 'withdrawal', w3.id, [{ accountCode: '3022', debit: 1500 }, { accountCode: '101', credit: 1500 }]);
    assert.equal(sys.getRawBalance('302'), 3000);
    assert.equal(sys.getRawBalance('3021'), 2000);
    assert.equal(sys.getRawBalance('3022'), 1500);
    assert.equal(sys.getCashBalance(), 43500);

    const expenseSum = sys.getTrialBalance().filter((a) => a.type === 'expense').reduce((s, a) => s + a.balance, 0);
    assert.equal(expenseSum, 0, 'withdrawals are not operating expenses');

    const summary = sys.withdrawalsSummary();
    assert.equal(summary.count, 3);
    assert.equal(summary.total, 6500);
    assert.equal(summary.owner_total, 3000);
    assert.equal(summary.family_total, 2000);
    assert.equal(summary.other_total, 1500);
    assertIntegrity(sys);
  });

  it('recoverable family advance debits 1031 receivable; settlement returns cash and reduces advance', (t) => {
    const sys = makeSys(t);
    const w = sys.createWithdrawal({
      date: '2027-01-06', withdrawal_type: 'family', amount: 10000, recoverable: 1, beneficiary: 'أخي',
    });
    assertSingleJournal(sys, 'withdrawal', w.id, [{ accountCode: '1031', debit: 10000 }, { accountCode: '101', credit: 10000 }]);
    assert.equal(sys.getRawBalance('1031'), 10000);
    assert.equal(sys.getRawBalance('3021'), 0);
    assert.equal(sys.getRawBalance('302'), 0);
    assert.equal(sys.withdrawalsSummary().outstanding_advances, 10000);

    const s = sys.settleWithdrawal(w.id, { date: '2027-01-12', amount: 4000, notes: 'دفعة أولى' });
    assert.equal(s.amount, 4000);
    assertSingleJournal(sys, 'withdrawal_settlement', s.id, [{ accountCode: '101', debit: 4000 }, { accountCode: '1031', credit: 4000 }]);
    assert.equal(sys.getCashBalance(), -6000, 'cash increases by settlement amount');
    assert.equal(sys.getRawBalance('1031'), 6000);
    assert.equal(sys.withdrawalsSummary().outstanding_advances, 6000);
    assert.equal(sys.listWithdrawals()[0].settled_amount, 4000);

    throwsCode(() => sys.settleWithdrawal(w.id, { date: '2027-01-13', amount: 6001 }), 'SETTLEMENT_EXCEEDS_BALANCE');
    assert.equal(sys.withdrawalsSummary().outstanding_advances, 6000);

    sys.settleWithdrawal(w.id, { date: '2027-01-14', amount: 6000 });
    assert.equal(sys.withdrawalsSummary().outstanding_advances, 0);
    assert.equal(sys.getRawBalance('1031'), 0);
    assert.equal(sys.getCashBalance(), 0);
    assertIntegrity(sys);
  });

  it('void/edit of advance blocked after settlement; non-recoverable void restores cash', (t) => {
    const sys = makeSys(t);
    const w = sys.createWithdrawal({ date: '2027-01-06', withdrawal_type: 'family', amount: 8000, recoverable: 1 });
    sys.settleWithdrawal(w.id, { date: '2027-01-08', amount: 3000 });

    throwsCode(() => sys.voidWithdrawal(w.id), 'UNSETTLED_WITHDRAWAL');
    throwsCode(() => sys.updateWithdrawal(w.id, { amount: 9000 }), 'UNSETTLED_WITHDRAWAL');
    assert.equal(sys.getCashBalance(), -5000);
    assert.equal(sys.getRawBalance('1031'), 5000);
    assertSingleJournal(sys, 'withdrawal', w.id, [{ accountCode: '1031', debit: 8000 }, { accountCode: '101', credit: 8000 }]);

    const finalW = sys.createWithdrawal({ date: '2027-01-09', withdrawal_type: 'owner_personal', amount: 2500 });
    throwsCode(() => sys.settleWithdrawal(finalW.id, { date: '2027-01-10', amount: 500 }), 'NOT_RECOVERABLE');
    sys.voidWithdrawal(finalW.id, 'إلغاء سحب');
    assert.equal(sys.getRawBalance('302'), 0);
    assert.equal(sys.getCashBalance(), -5000, 'only the outstanding advance affects cash now');
    assert.equal(activeJournalEntries(sys, 'withdrawal', finalW.id).length, 0);
    assertIntegrity(sys);
  });
});

describe('9. Liabilities and payments', () => {
  it('manual liability creation posts balanced journal with correct debit/credit accounts', (t) => {
    const sys = makeSys(t);
    const loan = sys.createLiability({
      creditor_name: 'قرض البنك', debt_type: 'loan', original_amount: 50000, date: '2027-01-05', due_date: '2027-06-01',
    });
    assert.equal(loan.original_amount, 50000);
    assert.equal(loan.amount_paid, 0);
    assert.equal(loan.remaining_balance, 50000);
    assert.equal(loan.source_type, 'manual');
    assertSingleJournal(sys, 'liability', loan.id, [{ accountCode: '101', debit: 50000 }, { accountCode: '202', credit: 50000 }]);
    assert.equal(sys.getCashBalance(), 50000);
    assert.equal(creditBalance(sys, '202'), 50000);

    const equip = sys.createLiability({
      creditor_name: 'معرض المعدات', debt_type: 'other', amount: 8000, date: '2027-01-06',
      account_code: '2012', debit_account_code: '105',
    });
    assertSingleJournal(sys, 'liability', equip.id, [{ accountCode: '105', debit: 8000 }, { accountCode: '2012', credit: 8000 }]);
    assert.equal(sys.getRawBalance('105'), 8000);
    assert.equal(creditBalance(sys, '2012'), 8000);
    assert.equal(sys.getCashBalance(), 50000);
    assert.equal(sys.liabilitiesSummary().remaining_balance, 58000);

    throwsCode(() => sys.createLiability({ creditor_name: 'x', debt_type: 'other', amount: 100, date: '2027-01-06', account_code: '101' }), 'INVALID_LIABILITY_ACCOUNT');
    assertIntegrity(sys);
  });

  it('partial payments reduce remaining_balance and cash; overpayment rejected; void restores all', (t) => {
    const sys = makeSys(t);
    const liab = sys.createLiability({ creditor_name: 'دائن', debt_type: 'loan', amount: 50000, date: '2027-01-05' });

    const p1 = sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-10', amount: 20000, payment_method: 'cash' });
    assertSingleJournal(sys, 'liability_payment', p1.id, [{ accountCode: '202', debit: 20000 }, { accountCode: '101', credit: 20000 }]);
    let row = sys.listLiabilities()[0];
    assert.equal(row.amount_paid, 20000);
    assert.equal(row.remaining_balance, 30000);
    assert.equal(sys.getCashBalance(), 30000);
    assert.equal(creditBalance(sys, '202'), 30000);

    throwsCode(() => sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-11', amount: 30001 }), 'PAYMENT_EXCEEDS_DEBT');
    assert.equal(sys.listLiabilityPayments(liab.id).length, 1);
    assert.equal(sys.listLiabilities()[0].remaining_balance, 30000);

    const p2 = sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-12', amount: 10000 });
    assert.equal(sys.listLiabilities()[0].remaining_balance, 20000);
    assert.equal(sys.getCashBalance(), 20000);

    const voided = sys.voidLiabilityPayment(p1.id, 'سداد خاطئ');
    assert.equal(voided.is_voided, 1);
    row = sys.listLiabilities()[0];
    assert.equal(row.amount_paid, 10000);
    assert.equal(row.remaining_balance, 40000);
    assert.equal(sys.getCashBalance(), 40000);
    assert.equal(creditBalance(sys, '202'), 40000);
    assert.equal(activeJournalEntries(sys, 'liability_payment', p1.id).length, 0);
    assert.equal(sys.listLiabilityPayments(liab.id).length, 1);
    assert.equal(sys.listLiabilityPayments(liab.id)[0].id, p2.id);
    assert.equal(sys.listLiabilityPayments().length, 1);

    sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-15', amount: 40000 });
    assert.equal(sys.listLiabilities({ outstandingOnly: true }).length, 0);
    assert.equal(sys.liabilitiesSummary().remaining_balance, 0);
    assertIntegrity(sys);
  });

  it('creditorStatement totals are correct and include credit-purchase linked liabilities', (t) => {
    const sys = makeSys(t);
    const purchase = sys.createPurchase({
      date: '2027-01-04', supplier: 'مورد الجودة', payment_method: 'credit',
      items: [{ item_name: 'سمسم', quantity: 4, unit_price: 5000 }],
    });
    const linked = sys.listLiabilities({ creditor: 'مورد الجودة' })[0];
    assert.ok(linked, 'credit purchase creates supplier liability');
    assert.equal(linked.source_type, 'purchase');
    assert.equal(linked.source_id, purchase.id);

    sys.createLiability({ creditor_name: 'مورد الجودة', debt_type: 'other', amount: 30000, date: '2027-01-06' });
    sys.createLiability({ creditor_name: 'دائن آخر', debt_type: 'other', amount: 99000, date: '2027-01-06' });

    const payment = sys.recordLiabilityPayment({ liability_id: linked.id, date: '2027-01-08', amount: 12000, payment_method: 'cash' });
    assert.ok(payment.id);
    const stmt = sys.creditorStatement('مورد الجودة');
    assert.equal(stmt.creditor_name, 'مورد الجودة');
    assert.equal(stmt.liabilities.length, 2);
    assert.equal(stmt.payments.length, 1);
    assert.equal(stmt.total_debt, 50000);
    assert.equal(stmt.total_paid, 12000);
    assert.equal(stmt.remaining_balance, 38000);
    assert.equal(stmt.liabilities.reduce((s, l) => s + l.remaining_balance, 0), stmt.remaining_balance);
    assert.ok(stmt.liabilities.some((l) => l.source_type === 'purchase' && l.source_id === purchase.id));
    assert.equal(creditBalance(sys, '201'), 8000, 'payment on linked purchase reduces AP 201');

    const otherStmt = sys.creditorStatement('دائن غير موجود');
    assert.deepEqual({ l: otherStmt.liabilities.length, p: otherStmt.payments.length, d: otherStmt.total_debt, r: otherStmt.remaining_balance }, { l: 0, p: 0, d: 0, r: 0 });
    assertIntegrity(sys);
  });
});
