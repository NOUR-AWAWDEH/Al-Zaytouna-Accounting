import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSys, assertArabic, assertIntegrity } from './helpers.mjs';

describe('Annual financial control reports (Phase 3)', () => {
  it('inventory valuation is historical book value from movements, not current inventory items or physical count', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2026-02-01', supplier: 'مورد', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
    });
    sys.createCogsEntry({ date: '2026-03-01', items: [{ item_name: 'طحين', quantity: 2 }] });
    sys.createWastageEntry({
      date: '2026-04-01', category: 'dough_loss',
      items: [{ item_name: 'طحين', quantity: 1, unit_name: 'كغ' }],
    });
    const item = sys.rawDb.prepare("SELECT * FROM inventory_items WHERE name = 'طحين'").get();
    assert.equal(Number(item.quantity), 7);
    assert.equal(Number(item.total_value), 7000);

    // Corrupt the current inventory_items display table to prove the report uses movements.
    sys.rawDb.prepare('UPDATE inventory_items SET quantity = 999, total_value = 999999, average_cost = 999 WHERE id = ?').run(item.id);

    const report = sys.getAnnualReport('year_end_inventory_valuation', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    assert.ok(report.title_ar.includes('الدفتري'));
    assert.equal(report.totals.book_value, 7000);
    assert.equal(report.totals.ledger_104, 7000);
    assert.equal(report.totals.difference, 0);
    assert.equal(report.totals.physical_verified, false);
    assert.equal(report.totals.opening_value, 0);
    assert.equal(report.totals.purchases_in, 10000);
    assert.equal(report.totals.consumption, 2000);
    assert.equal(report.totals.wastage, 1000);
    assert.equal(report.totals.closing_value, 7000);
    const row = report.sections[0].rows.find((r) => r.name === 'طحين');
    assert.equal(row.quantity, 7);
    assert.equal(row.book_value, 7000);

    // Physical verification is explicitly unavailable; no physical claim is made.
    assert.equal(report.kpis.find((k) => k.key === 'physical_status').value, 'غير متوفر — لا يوجد جرد فعلي مسجل');
    const statusSection = report.sections.find((s) => s.key === 'physical_verification_status');
    assert.ok(statusSection.rows.some((r) => r.status === 'غير متوفر — لا يوجد جرد فعلي مسجل'));
    const recon = report.sections.find((s) => s.key === 'ledger_reconciliation_104');
    assert.ok(recon.notes_ar.includes('دفترية فقط'));
    assert.ok(report.notes_ar.includes('ليست جرداً فعلياً'));
    assert.ok(report.warnings.some((w) => w.includes('دفترية تاريخية')));
    assert.ok(report.warnings.some((w) => w.includes('المطابقة مع حساب المخزون (104) تثبت الاتساق الدفتري فقط')));
  });

  it('receivables separate ledger control, credit sales records, and dated recoverable advances with disclosure', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-02-01', amount: 5000, payment_method: 'credit', product_name: 'مناقيش' });
    sys.createSale({ date: '2026-03-01', amount: 3000, payment_method: 'credit' });
    const familyAdvance = sys.createWithdrawal({
      date: '2026-04-01', withdrawal_type: 'family', amount: 4000, beneficiary: 'أخ', recoverable: true,
    });
    sys.settleWithdrawal(familyAdvance.id, { date: '2026-05-01', amount: 1000 });
    // Settlement after year-end must not reduce the year-end outstanding amount.
    sys.settleWithdrawal(familyAdvance.id, { date: '2027-01-10', amount: 500 });
    sys.createWithdrawal({
      date: '2026-06-01', withdrawal_type: 'owner_personal', amount: 2000, beneficiary: 'المالك', recoverable: true,
    });
    const current = sys.rawDb.prepare('SELECT settled_amount FROM withdrawals WHERE id = ?').get(familyAdvance.id);
    assert.equal(Number(current.settled_amount), 1500);

    const report = sys.getAnnualReport('annual_receivables', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    const keys = report.sections.map((s) => s.key);
    assert.deepEqual(keys.slice(0, 4), [
      'ledger_control_balances', 'credit_sales_records', 'recoverable_advances', 'ar_reconciliation_memo',
    ]);

    const control = report.sections.find((s) => s.key === 'ledger_control_balances');
    const row103 = control.rows.find((r) => r.account_code === '103');
    const row1031 = control.rows.find((r) => r.account_code === '1031');
    assert.equal(row103.closing_balance, 10000, 'credit sales 8000 + owner advance 2000');
    assert.equal(row1031.closing_balance, 3000, 'family advance 4000 - dated 2026 settlement 1000');
    assert.equal(report.totals.control_closing, 13000);

    const creditSales = report.sections.find((s) => s.key === 'credit_sales_records');
    assert.equal(creditSales.rows.length, 2);
    assert.ok(creditSales.rows.every((r) => r.party === 'غير محدد'));
    assert.equal(report.totals.credit_sales_total, 8000);
    assert.ok(creditSales.title_ar.includes('ليست أرصدة عملاء مؤكدة'));
    assert.equal(creditSales.rows.some((r) => r.aging_bucket || r.overdue_days), false);

    const advances = report.sections.find((s) => s.key === 'recoverable_advances');
    const familyRow = advances.rows.find((r) => r.beneficiary === 'أخ');
    assert.equal(familyRow.settled_to_date, 1000, 'uses settlements dated up to year-end');
    assert.equal(familyRow.outstanding, 3000);
    assert.equal(report.totals.advances_outstanding, 5000);
    assert.equal(report.totals.difference, 0);

    assert.ok(report.notes_ar.includes('لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات'));
    assert.ok(report.notes_ar.includes('وليست كشف ذمم مؤكداً'));
    assert.ok(report.warnings.some((w) => w.includes('لا يتتبع النظام العملاء')));
    const memo = report.sections.find((s) => s.key === 'ar_reconciliation_memo');
    assert.ok(memo.notes_ar.includes('لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات'));
  });

  it('payables uses as-of dated payments, aging, and ledger reconciliation', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2026-02-01', supplier: 'مورد أ', payment_method: 'credit',
      items: [{ item_name: 'سكر', quantity: 5, unit_price: 1000 }],
    });
    sys.createExpense({
      date: '2026-06-01', category: 'water', amount: 2000, payment_method: 'credit', description: 'فاتورة مياه',
    });
    sys.createFunding({ date: '2026-07-01', source_name: 'أخ', amount: 3000, funding_type: 'family_loan' });

    const supplierLiability = sys.listLiabilities().find((l) => l.source_type === 'purchase');
    sys.rawDb.prepare("UPDATE liabilities SET due_date = '2026-03-01' WHERE id = ?").run(supplierLiability.id);
    sys.recordLiabilityPayment({ liability_id: supplierLiability.id, date: '2026-04-01', amount: 2000, payment_method: 'cash' });
    sys.recordLiabilityPayment({ liability_id: supplierLiability.id, date: '2027-01-15', amount: 1000, payment_method: 'cash' });
    const current = sys.rawDb.prepare('SELECT remaining_balance FROM liabilities WHERE id = ?').get(supplierLiability.id);
    assert.equal(Number(current.remaining_balance), 2000);

    const report = sys.getAnnualReport('annual_payables_debts', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    assert.equal(report.totals.outstanding, 8000, 'supplier 3000 + accrued 2000 + loan 3000');
    assert.equal(report.totals.payments_total, 2000, 'post-year payment excluded from year-end report');
    assert.equal(report.totals.missing_due_date_count, 2);
    assert.equal(report.totals.ledger_liabilities, 8000);
    assert.equal(report.totals.ledger_difference, 0);

    const detail = report.sections.find((s) => s.key === 'payables_detail');
    const supplierRow = detail.rows.find((r) => r.creditor_name === 'مورد أ');
    assert.equal(supplierRow.paid_to_date, 2000);
    assert.equal(supplierRow.outstanding, 3000, 'must not use current remaining_balance 2000');
    assert.equal(supplierRow.aging_bucket, 'متأخر أكثر من 90 يوماً');
    assert.ok(supplierRow.overdue_days > 90);
    const missingRow = detail.rows.find((r) => r.creditor_name === 'فاتورة مياه');
    assert.equal(missingRow.aging_bucket, 'بدون تاريخ استحقاق');
    assert.equal(missingRow.missing_due_date, undefined);

    const summary = report.sections.find((s) => s.key === 'payables_summary');
    assert.equal(summary.rows.length, 3);
    const movement = report.sections.find((s) => s.key === 'payables_movement');
    assert.equal(movement.totals.additions, 10000);
    assert.equal(movement.totals.payments, 2000);
    assert.equal(movement.totals.closing_balance, 8000);
    const payments = report.sections.find((s) => s.key === 'payables_payments');
    assert.equal(payments.rows.length, 1);
    assert.equal(payments.rows[0].date, '2026-04-01');

    assert.ok(report.warnings.some((w) => w.includes('بلا تاريخ استحقاق')));
    const recon = report.sections.find((s) => s.key === 'payables_ledger_reconciliation');
    assert.equal(recon.totals.difference, 0);
  });

  it('annual cash reconciliation separates sessions, adjustments, derived closes and unclosed days', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-03-15', amount: 10000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2026-03-15', actual_balance: 9900, difference_note: 'عجز اختبار' });
    sys.closeCashSession({ date: '2026-03-20', closing_method: 'derived', difference_note: 'إغلاق تقديري' });
    sys.createSale({ date: '2026-04-01', amount: 500, payment_method: 'cash' });

    const report = sys.getAnnualReport('annual_cash_reconciliation', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    assert.equal(report.totals.sessions_count, 2);
    assert.equal(report.totals.actual_count, 1);
    assert.equal(report.totals.derived_count, 1);
    assert.equal(report.totals.combined_count, 0);
    assert.equal(report.totals.shortage_total, 100);
    assert.equal(report.totals.overage_total, 0);
    assert.equal(report.totals.net_adjustments, -100);
    assert.equal(report.totals.unclosed_count, 1, '2026-04-01 has cash movement after last close');
    assert.equal(report.totals.closing_ledger_cash, 10400);
    assert.equal(report.totals.counted_balance, 9900);
    assert.equal(report.totals.bridge_residual, 0);

    const sessions = report.sections.find((s) => s.key === 'cash_sessions');
    const derived = sessions.rows.find((r) => r.closing_method === 'derived');
    assert.equal(derived.closing_method_ar, 'إغلاق تقديري');
    assert.equal(derived.closing_status_ar, 'تقديري غير موثّق بالعدّ');
    assert.equal(derived.actual_counted_balance, null);
    assert.equal(derived.derived_balance, 9900);

    const special = report.sections.find((s) => s.key === 'derived_and_combined_sessions');
    assert.equal(special.rows.length, 1);
    assert.ok(special.rows[0].notes_ar.includes('تقديري غير موثق بالعدّ'));

    const coverage = report.sections.find((s) => s.key === 'coverage');
    assert.ok(coverage.rows.some((r) => r.description.includes('الأيام غير المغلقة') && r.value === '1'));
    assert.ok(report.warnings.some((w) => w.includes('غير مغلقة')));
    assert.ok(report.warnings.some((w) => w.includes('تقديري')));
    assert.ok(report.notes_ar.includes('الرصيد التقديري غير موثق بالعدّ'));
    const physical = report.sections.find((s) => s.key === 'physical_cash_reconciliation');
    assert.ok(physical.rows.some((r) => r.description.includes('تقديري غير موثق بالعدّ')));
    assert.ok(report.unclosed_days.length === 1);
    assert.equal(report.unclosed_days[0].date, '2026-04-01');
    assertIntegrity(sys);
  });
});
