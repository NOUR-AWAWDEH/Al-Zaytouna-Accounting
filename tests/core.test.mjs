import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAIN_ACCOUNT_CODES, makeSys, assertArabic, throwsCode, captureError, creditBalance,
  activeJournalEntries, assertSingleJournal, assertIntegrity, postJournal,
} from './helpers.mjs';

describe('1. Schema, settings & chart of accounts', () => {
  it('seeds all main accounts with Arabic names and types, default settings, FKs on, and no demo data', (t) => {
    const sys = makeSys(t);
    const accounts = sys.rawDb.prepare('SELECT * FROM accounts ORDER BY code').all();
    const byCode = new Map(accounts.map((a) => [a.code, a]));

    for (const code of MAIN_ACCOUNT_CODES) {
      const a = byCode.get(code);
      assert.ok(a, `main account ${code} exists`);
      assert.equal(a.parent_code, null, `${code} is a top-level main account`);
      assert.equal(a.is_system, 1, `${code} is marked system account`);
      assert.equal(a.is_active, 1, `${code} is active`);
      assertArabic(a.name_ar, `account ${code} Arabic name`);
      assert.equal(typeof a.name_en, 'string');
    }
    assert.equal(MAIN_ACCOUNT_CODES.length, 25);

    const expectedTypes = {
      asset: ['101', '102', '103', '104', '105', '106'],
      liability: ['201', '202', '203', '204'],
      equity: ['301', '302'],
      revenue: ['401'],
      expense: ['501', '502', '503', '504', '505', '506', '507', '508', '509', '510', '511', '512'],
    };
    for (const [type, codes] of Object.entries(expectedTypes)) {
      for (const code of codes) assert.equal(byCode.get(code).type, type, `${code} type ${type}`);
    }

    const settings = sys.getSettings();
    assert.equal(settings.accounting_start_date, '2026-01-01');
    assert.equal(settings.currency, 'ILS');
    assert.equal(settings.language, 'ar');
    assert.equal(String(settings.rtl), '1');

    assert.equal(Number(sys.rawDb.prepare('PRAGMA foreign_keys').get().foreign_keys), 1);
    for (const table of [
      'sales', 'purchases', 'expenses', 'funding', 'withdrawals',
      'liabilities', 'liability_payments', 'journal_entries', 'journal_entry_lines', 'cash_sessions',
    ]) {
      assert.equal(Number(sys.rawDb.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c), 0, `${table} starts empty`);
    }
    assert.equal(sys.getCashBalance(), 0);
    assert.equal(sys.health().ok, true);
    assertIntegrity(sys);
  });
});

describe('2 & 3. Journal engine invariants and input validation', () => {
  it('enforces FK constraints, line constraints, balanced headers, and one active journal per reference', (t) => {
    const sys = makeSys(t);
    const db = sys.rawDb;
    const sale = sys.createSale({ date: '2027-01-05', amount: 5000, payment_method: 'cash' });
    const first = activeJournalEntries(sys, 'sale', sale.id)[0];

    // Unique partial index prevents a second active journal for the same transaction.
    const dupErr = captureError(() => db.prepare(`INSERT INTO journal_entries
      (entry_date, reference_type, reference_id, description, total_debit, total_credit)
      VALUES ('2027-01-05', 'sale', ?, 'duplicate', 5000, 5000)`).run(sale.id));
    assert.match(String(dupErr.message), /UNIQUE/i);

    // Foreign keys prevent orphan lines / nonexistent accounts.
    captureError(() => db.prepare(`INSERT INTO journal_entry_lines (entry_id, account_code, debit, credit)
      VALUES (?, '999', 100, 0)`).run(first.id));
    captureError(() => db.prepare(`INSERT INTO journal_entry_lines (entry_id, account_code, debit, credit)
      VALUES (999999, '101', 100, 0)`).run());

    // CHECK constraints reject unbalanced headers and two-sided lines.
    captureError(() => db.prepare(`INSERT INTO journal_entries
      (entry_date, reference_type, reference_id, description, total_debit, total_credit)
      VALUES ('2027-01-05', 'bad', 77, 'unbalanced', 200, 100)`).run());

    // Engine-level validation rejects bad journals before writing rows.
    const base = { entryDate: '2027-01-05', referenceType: 'unit_test', referenceId: 901 };
    throwsCode(() => postJournal(db, { ...base, lines: [{ accountCode: '101', debit: 100 }, { accountCode: '401', credit: 90 }] }), 'UNBALANCED_JOURNAL');
    throwsCode(() => postJournal(db, { ...base, lines: [{ accountCode: '101', debit: 100 }] }), 'INVALID_LINES');
    throwsCode(() => postJournal(db, { ...base, lines: [{ accountCode: '999', debit: 100 }, { accountCode: '401', credit: 100 }] }), 'INVALID_ACCOUNT');
    throwsCode(() => postJournal(db, { ...base, lines: [{ accountCode: '101', debit: 50, credit: 50 }, { accountCode: '401', credit: 50 }] }), 'INVALID_LINE');
    throwsCode(() => postJournal(db, { ...base, lines: [{ accountCode: '101', debit: -50 }, { accountCode: '401', credit: -50 }] }), 'INVALID_AMOUNT');

    assert.equal(Number(db.prepare("SELECT COUNT(*) AS c FROM journal_entries WHERE reference_type IN ('unit_test', 'bad')").get().c), 0);
    assertSingleJournal(sys, 'sale', sale.id, [{ accountCode: '101', debit: 5000 }, { accountCode: '401', credit: 5000 }]);
    assertIntegrity(sys);
  });

  it('rejects dates before accounting start and malformed/impossible dates without partial writes', (t) => {
    const sys = makeSys(t);
    const badDates = ['2025-12-31', '2025-01-01', '2027-02-30', '2027-13-01', '2027-00-10', '2027-01-00', '2027-1-5', '05/01/2027', '20270105', '', null, 20270105];
    for (const date of badDates) {
      const expectedCode = date === '2025-12-31' || date === '2025-01-01'
        ? 'BEFORE_START_DATE' : 'INVALID_DATE';
      throwsCode(() => sys.createSale({ date, amount: 1000, payment_method: 'cash' }), expectedCode);
      throwsCode(() => sys.createPurchase({ date, payment_method: 'cash', items: [{ item_name: 'طحين', quantity: 1, unit_price: 500 }] }), expectedCode);
      throwsCode(() => sys.createExpense({ date, category: 'rent', amount: 500, payment_method: 'cash' }), expectedCode);
      throwsCode(() => sys.createFunding({ date, amount: 500, funding_type: 'family_loan' }), expectedCode);
      throwsCode(() => sys.createWithdrawal({ date, amount: 500, withdrawal_type: 'owner_personal' }), expectedCode);
    }
    sys.createSale({ date: '2027-12-31', amount: 1000 });
    assert.equal(sys.listSales().length, 1);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), 1);
    assertIntegrity(sys);
  });

  it('rejects zero, negative, fractional, string, and NaN amounts atomically across modules', (t) => {
    const sys = makeSys(t);
    const liability = sys.createLiability({ creditor_name: 'دائن', debt_type: 'loan', amount: 10000, date: '2027-01-05' });
    const w = sys.createWithdrawal({ date: '2027-01-05', withdrawal_type: 'family', amount: 5000, recoverable: 1 });
    const journalCountBefore = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c);

    for (const amount of [0, -100, 10.5, '100', NaN, Infinity, null, undefined]) {
      throwsCode(() => sys.createSale({ date: '2027-01-05', amount }), 'INVALID_AMOUNT');
      throwsCode(() => sys.createExpense({ date: '2027-01-05', category: 'gas', amount }), 'INVALID_AMOUNT');
      throwsCode(() => sys.createFunding({ date: '2027-01-05', amount, funding_type: 'owner_capital' }), 'INVALID_AMOUNT');
      throwsCode(() => sys.createWithdrawal({ date: '2027-01-05', withdrawal_type: 'other', amount }), 'INVALID_AMOUNT');
      throwsCode(() => sys.createLiability({ creditor_name: 'x', debt_type: 'other', amount, date: '2027-01-05' }), 'INVALID_AMOUNT');
      throwsCode(() => sys.recordLiabilityPayment({ liability_id: liability.id, date: '2027-01-05', amount }), 'INVALID_AMOUNT');
      throwsCode(() => sys.settleWithdrawal(w.id, { date: '2027-01-05', amount }), 'INVALID_AMOUNT');
      throwsCode(() => sys.createPurchase({ date: '2027-01-05', payment_method: 'cash', items: [{ item_name: 'ب', quantity: 2, unit_price: amount }] }), 'INVALID_AMOUNT');
    }

    assert.equal(sys.listSales().length, 0);
    assert.equal(sys.listExpenses().length, 0);
    assert.equal(sys.listFunding().length, 0);
    assert.equal(sys.listPurchases().length, 0);
    assert.equal(sys.listWithdrawals().length, 1);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), journalCountBefore);
    assertIntegrity(sys);
  });

  it('mixed create/edit/void lifecycle leaves no duplicate active journals and voids remove accounting effects', (t) => {
    const sys = makeSys(t);
    const sale = sys.createSale({ date: '2027-01-05', amount: 10000, payment_method: 'cash' });
    sys.updateSale(sale.id, { amount: 12000 });
    sys.updateSale(sale.id, { amount: 15000, notes: 'ثالث' });
    assertSingleJournal(sys, 'sale', sale.id, [{ accountCode: '101', debit: 15000 }, { accountCode: '401', credit: 15000 }]);
    assert.equal(sys.getCashBalance(), 15000);

    // Cash movements view only reflects non-voided cash lines.
    assert.equal(sys.listCashMovements().filter((m) => m.reference_type === 'sale' && m.reference_id === sale.id).length, 1);

    sys.voidSale(sale.id, 'إلغاء كامل');
    assert.equal(sys.getCashBalance(), 0);
    assert.equal(creditBalance(sys, '401'), 0);
    assert.equal(activeJournalEntries(sys, 'sale', sale.id).length, 0);
    assert.equal(sys.listCashMovements().filter((m) => m.reference_type === 'sale' && m.reference_id === sale.id).length, 0);
    const allSaleJournals = sys.rawDb.prepare("SELECT * FROM journal_entries WHERE reference_type = 'sale' AND reference_id = ?").all(sale.id);
    assert.equal(allSaleJournals.length, 3, 'old versions kept as voided history');
    for (const j of allSaleJournals) {
      assert.equal(j.is_voided, 1);
      assert.ok(j.void_reason);
    }
    assert.equal(sys.getJournal({}).filter((r) => r.reference_type === 'sale' && r.reference_id === sale.id).every((r) => r.is_voided === true), true);
    assertIntegrity(sys);
  });
});

describe('4. Sales', () => {
  it('cash sale debits 101 / credits 401 and increases cash; credit sale debits 103 and leaves cash unchanged', (t) => {
    const sys = makeSys(t);
    const cashSale = sys.createSale({ date: '2027-01-05', amount: 15000, payment_method: 'cash', notes: 'بيع نقدي' });
    assertSingleJournal(sys, 'sale', cashSale.id, [{ accountCode: '101', debit: 15000 }, { accountCode: '401', credit: 15000 }]);
    assert.equal(sys.getCashBalance(), 15000);
    assert.equal(sys.getRawBalance('103'), 0);
    assert.equal(creditBalance(sys, '401'), 15000);

    const creditSale = sys.createSale({ date: '2027-01-05', amount: 7000, payment_method: 'credit' });
    assertSingleJournal(sys, 'sale', creditSale.id, [{ accountCode: '103', debit: 7000 }, { accountCode: '401', credit: 7000 }]);
    assert.equal(sys.getCashBalance(), 15000);
    assert.equal(sys.getRawBalance('103'), 7000);
    assert.equal(creditBalance(sys, '401'), 22000);
    assertIntegrity(sys);
  });

  it('stores an optional product name on sales and preserves it when editing', (t) => {
    const sys = makeSys(t);
    const named = sys.createSale({
      date: '2027-01-05', amount: 15000, payment_method: 'cash', product_name: '  كعكة جبن  ',
    });
    assert.equal(named.product_name, 'كعكة جبن');
    const unnamed = sys.createSale({ date: '2027-01-05', amount: 5000, payment_method: 'cash' });
    assert.equal(unnamed.product_name, '');
    sys.updateSale(named.id, { amount: 16000 });
    assert.equal(sys.listSales({ from: '2027-01-05', to: '2027-01-05' })
      .find((row) => row.id === named.id).product_name, 'كعكة جبن');
    sys.updateSale(named.id, { product_name: '' });
    assert.equal(sys.listSales().find((row) => row.id === named.id).product_name, '');
    assertIntegrity(sys);
  });

  it('editing cash sale to credit voids old journal, applies new balances once, and salesSummary is accurate', (t) => {
    const sys = makeSys(t);
    const s1 = sys.createSale({ date: '2027-01-05', amount: 10000, payment_method: 'cash' });
    sys.createSale({ date: '2027-01-06', amount: 4000, payment_method: 'credit' });
    sys.createSale({ date: '2027-02-01', amount: 6000, payment_method: 'cash' });

    assert.deepEqual(sys.salesSummary({ from: '2027-01-01', to: '2027-01-31' }), {
      count: 2, total: 14000, cash_total: 10000, credit_total: 4000,
    });

    const originalJournalId = activeJournalEntries(sys, 'sale', s1.id)[0].id;
    sys.updateSale(s1.id, { payment_method: 'credit', amount: 12500 });

    assertSingleJournal(sys, 'sale', s1.id, [{ accountCode: '103', debit: 12500 }, { accountCode: '401', credit: 12500 }]);
    assert.notEqual(activeJournalEntries(sys, 'sale', s1.id)[0].id, originalJournalId);
    assert.equal(Number(sys.rawDb.prepare('SELECT is_voided FROM journal_entries WHERE id = ?').get(originalJournalId).is_voided), 1);
    assert.equal(sys.getCashBalance(), 6000, 'only the February cash sale remains in cash');
    assert.equal(sys.getRawBalance('103'), 16500);
    assert.equal(creditBalance(sys, '401'), 22500);
    assert.deepEqual(sys.salesSummary({ from: '2027-01-01', to: '2027-01-31' }), {
      count: 2, total: 16500, cash_total: 0, credit_total: 16500,
    });

    sys.updateSale(s1.id, { payment_method: 'cash' });
    assertSingleJournal(sys, 'sale', s1.id, [{ accountCode: '101', debit: 12500 }, { accountCode: '401', credit: 12500 }]);
    assert.equal(sys.getCashBalance(), 18500);
    assert.equal(sys.getRawBalance('103'), 4000);
    assert.equal(sys.salesSummary({ from: '2027-02-01', to: '2027-02-28' }).total, 6000);
    assertIntegrity(sys);
  });

  it('voiding a sale restores cash/receivable/revenue balances and excludes it from summaries', (t) => {
    const sys = makeSys(t);
    const cashSale = sys.createSale({ date: '2027-01-07', amount: 8000, payment_method: 'cash' });
    sys.createSale({ date: '2027-01-07', amount: 3000, payment_method: 'credit' });

    const voided = sys.voidSale(cashSale.id, 'طلب العميل الإلغاء');
    assert.equal(voided.is_voided, 1);
    assert.equal(voided.void_reason, 'طلب العميل الإلغاء');
    assert.equal(sys.getCashBalance(), 0);
    assert.equal(sys.getRawBalance('103'), 3000);
    assert.equal(creditBalance(sys, '401'), 3000);
    assert.equal(activeJournalEntries(sys, 'sale', cashSale.id).length, 0);
    assert.equal(sys.listSales().length, 1);
    assert.equal(sys.listSales({ includeVoided: true }).length, 2);
    assert.deepEqual(sys.salesSummary(), { count: 1, total: 3000, cash_total: 0, credit_total: 3000 });

    throwsCode(() => sys.voidSale(cashSale.id), 'NOT_FOUND');
    assertIntegrity(sys);
  });
});

describe('5. Purchases & inventory', () => {
  it('cash purchase Dr 104/Cr 101; credit purchase Dr 104/Cr 201 with auto-linked supplier liability (posted once)', (t) => {
    const sys = makeSys(t);
    const cashP = sys.createPurchase({
      date: '2027-01-04', supplier: 'مورد نقدي', payment_method: 'cash',
      items: [{ item_name: 'دقيق', quantity: 10, unit_price: 300 }],
    });
    assert.equal(cashP.total_amount, 3000);
    assertSingleJournal(sys, 'purchase', cashP.id, [{ accountCode: '104', debit: 3000 }, { accountCode: '101', credit: 3000 }]);
    assert.equal(sys.getCashBalance(), -3000);
    assert.equal(sys.getRawBalance('104'), 3000);
    assert.equal(sys.listLiabilities().length, 0);

    const creditP = sys.createPurchase({
      date: '2027-01-05', supplier: 'مورد آجل', payment_method: 'credit',
      items: [{ item_name: 'جبنة', quantity: 4, unit_price: 1000 }],
    });
    assert.equal(creditP.total_amount, 4000);
    assertSingleJournal(sys, 'purchase', creditP.id, [{ accountCode: '104', debit: 4000 }, { accountCode: '201', credit: 4000 }]);
    assert.equal(sys.getCashBalance(), -3000, 'credit purchase does not change cash');
    assert.equal(sys.getRawBalance('104'), 7000, 'inventory ledger is not double-posted');
    assert.equal(creditBalance(sys, '201'), 4000, 'accounts payable credited once');

    const supplierLiabs = sys.listLiabilities({ creditor: 'مورد آجل' });
    assert.equal(supplierLiabs.length, 1);
    const liab = supplierLiabs[0];
    assert.equal(liab.source_type, 'purchase');
    assert.equal(liab.source_id, creditP.id);
    assert.equal(liab.debt_type, 'supplier');
    assert.equal(liab.account_code, '201');
    assert.equal(liab.original_amount, 4000);
    assert.equal(liab.remaining_balance, 4000);
    assert.equal(liab.amount_paid, 0);
    assert.equal(liab.is_voided, 0);
    assertIntegrity(sys);
  });

  it('tracks inventory quantity, weighted average cost, and inventory_movements across two purchases', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2027-01-03', supplier: 'م', payment_method: 'cash',
      items: [{ item_name: 'زيت', quantity: 10, unit_price: 200 }],
    });
    sys.createPurchase({
      date: '2027-01-08', supplier: 'م', payment_method: 'credit',
      items: [{ item_name: 'زيت', quantity: 5, unit_price: 350 }],
    });

    const inv = sys.listInventory().find((i) => i.name === 'زيت');
    assert.ok(inv);
    assert.equal(inv.quantity, 15);
    assert.equal(inv.average_cost, 250); // (10*200 + 5*350) / 15 = 250 agorots
    assert.equal(inv.total_value, 3750);
    assert.equal(sys.getRawBalance('104'), 3750);

    const movements = sys.rawDb.prepare('SELECT * FROM inventory_movements WHERE inventory_item_id = ? ORDER BY id').all(inv.id);
    assert.equal(movements.length, 2);
    assert.deepEqual(movements.map((m) => m.movement_type), ['purchase_in', 'purchase_in']);
    assert.deepEqual(movements.map((m) => m.quantity), [10, 5]);
    assert.deepEqual(movements.map((m) => m.unit_cost), [200, 350]);
    assert.deepEqual(movements.map((m) => m.total_cost), [2000, 1750]);
    assert.deepEqual(movements.map((m) => m.movement_date), ['2027-01-03', '2027-01-08']);
    assertIntegrity(sys);
  });

  it('edit and void of purchase reverse inventory, journals, and liabilities exactly once', (t) => {
    const sys = makeSys(t);
    const p1 = sys.createPurchase({
      date: '2027-01-04', supplier: 'مورد', payment_method: 'credit',
      items: [{ item_name: 'خميرة', quantity: 10, unit_price: 200 }],
    });
    const oldJournalId = activeJournalEntries(sys, 'purchase', p1.id)[0].id;

    sys.updatePurchase(p1.id, {
      payment_method: 'cash', total_amount: 1500,
      items: [{ item_name: 'خميرة', quantity: 5, unit_price: 300 }],
    });

    let inv = sys.listInventory().find((i) => i.name === 'خميرة');
    assert.equal(inv.quantity, 5);
    assert.equal(inv.average_cost, 300);
    assert.equal(inv.total_value, 1500);
    assertSingleJournal(sys, 'purchase', p1.id, [{ accountCode: '104', debit: 1500 }, { accountCode: '101', credit: 1500 }]);
    assert.notEqual(activeJournalEntries(sys, 'purchase', p1.id)[0].id, oldJournalId);
    assert.equal(sys.getCashBalance(), -1500);
    assert.equal(sys.getRawBalance('104'), 1500);
    assert.equal(creditBalance(sys, '201'), 0);
    assert.equal(sys.listLiabilities({ creditor: 'مورد' }).length, 0, 'linked liability removed on cash conversion');
    assert.equal(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM purchase_items WHERE purchase_id = ?').get(p1.id).c, 1);

    const p2 = sys.createPurchase({
      date: '2027-01-06', supplier: 'مورد', payment_method: 'cash',
      items: [{ item_name: 'خميرة', quantity: 5, unit_price: 600 }],
    });
    inv = sys.listInventory().find((i) => i.name === 'خميرة');
    assert.equal(inv.quantity, 10);
    assert.equal(inv.average_cost, 450); // (1500 + 3000) / 10

    sys.voidPurchase(p1.id, 'إلغاء المشتريات');
    inv = sys.listInventory().find((i) => i.name === 'خميرة');
    assert.equal(inv.quantity, 5, 'only p2 quantity remains');
    assert.equal(inv.average_cost, 600);
    assert.equal(inv.total_value, 3000);
    assert.equal(sys.getRawBalance('104'), 3000);
    assert.equal(sys.getCashBalance(), -3000);
    assert.equal(activeJournalEntries(sys, 'purchase', p1.id).length, 0);
    assert.equal(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_movements WHERE purchase_item_id NOT IN (SELECT id FROM purchase_items)').get().c, 0);
    assert.equal(p2.is_voided, 0);
    assertIntegrity(sys);
  });

  it('cannot edit or void credit purchase or its liability after a payment is recorded', (t) => {
    const sys = makeSys(t);
    const p = sys.createPurchase({
      date: '2027-01-06', supplier: 'مورد القمح', payment_method: 'credit',
      items: [{ item_name: 'قمح', quantity: 10, unit_price: 500 }],
    });
    const liab = sys.listLiabilities({ creditor: 'مورد القمح' })[0];
    sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-10', amount: 2000, payment_method: 'cash' });

    throwsCode(() => sys.updatePurchase(p.id, {
      total_amount: 6000, items: [{ item_name: 'قمح', quantity: 10, unit_price: 600 }],
    }), 'PAID_LIABILITY');
    throwsCode(() => sys.voidPurchase(p.id), 'PAID_LIABILITY');
    // Direct edit of a source-linked liability is rejected (LINKED_LIABILITY or PAID_LIABILITY); both block the edit.
    const editLiabErr = captureError(() => sys.updateLiability(liab.id, { amount: 7000 }));
    assert.ok(['LINKED_LIABILITY', 'PAID_LIABILITY'].includes(editLiabErr.code), `unexpected code ${editLiabErr.code}`);
    throwsCode(() => sys.voidLiability(liab.id), 'PAID_LIABILITY');

    const afterP = sys.listPurchases().find((x) => x.id === p.id);
    assert.equal(afterP.is_voided, 0);
    assert.equal(afterP.total_amount, 5000);
    const afterL = sys.listLiabilities().find((l) => l.id === liab.id);
    assert.equal(afterL.amount_paid, 2000);
    assert.equal(afterL.remaining_balance, 3000);
    assert.equal(afterL.is_voided, 0);
    assertSingleJournal(sys, 'purchase', p.id, [{ accountCode: '104', debit: 5000 }, { accountCode: '201', credit: 5000 }]);
    assert.equal(creditBalance(sys, '201'), 3000, 'remaining payable after partial payment');
    assert.equal(sys.getCashBalance(), -2000);
    assertIntegrity(sys);
  });
});
