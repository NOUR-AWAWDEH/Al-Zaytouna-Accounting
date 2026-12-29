import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSys, captureError, creditBalance, assertSingleJournal, assertIntegrity,
} from './helpers.mjs';

/**
 * Regression tests for cross-module accounting defects found while probing the core.
 * These assert accounting invariants from the spec (sections 4.3, 4.7, 6, 7).
 */
describe('Accounting regression defects (discovered by test suite)', () => {
  it('BUG-1: paying a credit-expense liability reduces the liability account credited by the expense', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2027-01-05', amount: 30000, payment_method: 'cash' });
    const exp = sys.createExpense({
      date: '2027-01-06', category: 'electricity', amount: 10000, payment_method: 'credit', description: 'شركة الكهرباء',
    });

    // Derive the liability account from the expense's own credit journal line (works for 201 or 2011).
    const journal = assertSingleJournal(sys, 'expense', exp.id);
    const credits = journal.lines.filter((l) => l.credit > 0);
    assert.equal(credits.length, 1);
    const liabilityAccount = credits[0].account_code;
    const liabilityType = sys.rawDb.prepare('SELECT type FROM accounts WHERE code = ?').get(liabilityAccount).type;
    assert.equal(liabilityType, 'liability');
    assert.equal(creditBalance(sys, liabilityAccount), 10000);

    const liab = sys.listLiabilities().find((l) => l.source_type === 'expense' && l.source_id === exp.id);
    assert.ok(liab);

    // Partial payment of 4000: the corresponding liability account in the ledger must drop to 6000.
    sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-10', amount: 4000, payment_method: 'cash' });
    assert.equal(sys.getCashBalance(), 26000, 'cash reduced by payment');
    assert.equal(sys.listLiabilities().find((l) => l.id === liab.id).remaining_balance, 6000);
    assert.equal(
      creditBalance(sys, liabilityAccount),
      6000,
      `payment must reduce credited liability account ${liabilityAccount} (spec 4.7), not an unrelated liability account`,
    );

    // Full settlement of the remainder must zero that liability account in the ledger.
    sys.recordLiabilityPayment({ liability_id: liab.id, date: '2027-01-11', amount: 6000, payment_method: 'cash' });
    assert.equal(creditBalance(sys, liabilityAccount), 0, 'fully settled liability leaves zero credit balance on its ledger account');
    assertIntegrity(sys);
  });

  it('BUG-2: inventory_items.total_value matches actual cost and GL 104 despite rounded average cost', (t) => {
    const sys = makeSys(t);
    // Total cost = 3*100 + 1*101 = 401 agorots for 4 units => exact average 100.25 agorots.
    sys.createPurchase({
      date: '2027-01-05', payment_method: 'cash',
      items: [{ item_name: 'طحين فاخر', quantity: 3, unit_price: 100 }],
    });
    sys.createPurchase({
      date: '2027-01-06', payment_method: 'cash',
      items: [{ item_name: 'طحين فاخر', quantity: 1, unit_price: 101 }],
    });

    const inv = sys.listInventory().find((i) => i.name === 'طحين فاخر');
    assert.equal(inv.quantity, 4);
    assert.equal(inv.average_cost, Math.round(401 / 4), 'average_cost is rounded integer agorots');
    assert.equal(inv.total_value, 401, 'total_value must be actual cost (401), not qty * rounded average (400)');
    assert.equal(sys.getRawBalance('104'), 401);
    assert.equal(inv.total_value, sys.getRawBalance('104'), 'inventory subledger value equals general ledger account 104');
    assertIntegrity(sys);
  });

  it('BUG-3: voidLiability on an unpaid source-linked liability is guarded by domain error, not JOURNAL_NOT_FOUND', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2027-01-05', supplier: 'مورد القمح', payment_method: 'credit',
      items: [{ item_name: 'قمح', quantity: 10, unit_price: 500 }],
    });
    const liab = sys.listLiabilities()[0];
    assert.equal(liab.source_type, 'purchase');

    // Linked liabilities no longer own a reference_type='liability' journal.
    // Attempting to void one directly must either be rejected with a domain guard (LINKED_LIABILITY)
    // or paid-guard, never fail with JOURNAL_NOT_FOUND from looking up a nonexistent journal.
    const err = captureError(() => sys.voidLiability(liab.id, 'محاولة إلغاء مباشر'));
    assert.ok(
      ['LINKED_LIABILITY', 'PAID_LIABILITY'].includes(err.code),
      `Expected domain guard (LINKED_LIABILITY) for linked liability void, got "${err.code}": ${err.message}`,
    );

    assert.equal(sys.listLiabilities().length, 1);
    assert.equal(sys.listLiabilities()[0].is_voided, 0);
    assertSingleJournal(sys, 'purchase', liab.source_id, [{ accountCode: '104', debit: 5000 }, { accountCode: '201', credit: 5000 }]);
    assertIntegrity(sys);
  });
});
