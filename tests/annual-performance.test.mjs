import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSys, assertArabic, assertIntegrity } from './helpers.mjs';

function seedPerformanceYear(sys) {
  sys.createSale({ date: '2026-01-15', amount: 10000, payment_method: 'cash', product_name: 'مناقيش' });
  sys.createSale({ date: '2026-02-20', amount: 4000, payment_method: 'credit', product_name: 'فطاير' });
  sys.createSale({ date: '2026-02-25', amount: 6000, payment_method: 'cash' });

  sys.createPurchase({
    date: '2026-01-10', supplier: 'مورد أ', payment_method: 'cash',
    items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
  });
  sys.createPurchase({
    date: '2026-02-15', supplier: 'مورد ب', payment_method: 'credit',
    items: [
      { item_name: 'طحين', quantity: 5, unit_price: 1200 },
      { item_name: 'سكر', quantity: 2, unit_price: 500 },
    ],
  });
  sys.createCogsEntry({ date: '2026-02-28', items: [{ item_name: 'طحين', quantity: 2 }] });
  sys.createWastageEntry({
    date: '2026-03-10', category: 'dough_loss',
    items: [{ item_name: 'طحين', quantity: 1, unit_name: 'كغ' }],
  });
  sys.createWastageEntry({
    date: '2026-03-10', category: 'bad_quality',
    items: [{ item_name: 'خبز صاج', quantity: 3, unit_name: 'قطعة', estimated_unit_cost: 500 }],
  });
  sys.createExpense({ date: '2026-01-20', category: 'electricity', amount: 1000, payment_method: 'cash' });
  sys.createExpense({ date: '2026-02-10', category: 'rent', amount: 2000, payment_method: 'credit' });
}

describe('Annual performance reports (Phase 5)', () => {
  it('annual sales analysis reconciles to 401 with monthly/payment/product breakdowns and no customer claims', (t) => {
    const sys = makeSys(t);
    seedPerformanceYear(sys);
    const report = sys.getAnnualReport('annual_sales_analysis', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    assert.equal(report.totals.amount, 20000);
    assert.equal(report.totals.cash, 16000);
    assert.equal(report.totals.credit, 4000);
    assert.equal(report.totals.count, 3);
    assert.equal(report.totals.ledger_401, 20000);
    assert.equal(report.totals.difference, 0);

    const monthly = report.sections.find((s) => s.key === 'sales_monthly');
    assert.equal(monthly.rows.length, 2);
    assert.equal(monthly.rows[0].date, '2026-01');
    assert.equal(monthly.rows[0].amount, 10000);
    assert.equal(monthly.rows[1].amount, 10000);
    assert.equal(monthly.totals.amount, 20000);
    assert.equal(monthly.chart.valueKey, 'amount');

    const products = report.sections.find((s) => s.key === 'sales_by_product');
    const flourless = products.rows.find((r) => r.product_name === 'بدون اسم');
    assert.equal(flourless.amount, 6000);
    assert.equal(products.rows.every((r) => r.quantity === undefined && r.customer === undefined), true);
    assert.ok(products.notes_ar.includes('ليست ذمماً مؤكدة'));
    assert.ok(report.warnings.some((w) => w.includes('كميات مبيعة')));
    assert.ok(report.warnings.some((w) => w.includes('المبيعات الآجلة')));
  });

  it('annual expense analysis reconciles ledger 502-514 (excluding 501) to source records without double counting', (t) => {
    const sys = makeSys(t);
    seedPerformanceYear(sys);
    const report = sys.getAnnualReport('annual_expense_analysis', { fiscal_year: 2026 });
    assert.equal(report.totals.ledger_expenses, 4067, 'electricity 1000 + rent 2000 + wastage 1067');
    assert.equal(report.totals.expenses_records, 3000);
    assert.equal(report.totals.wastage_journaled, 1067);
    assert.equal(report.totals.cash_shortage, 0);
    assert.equal(report.totals.sources_total, 4067);
    assert.equal(report.totals.difference, 0);
    const byAccount = report.sections.find((s) => s.key === 'expenses_by_account');
    assert.equal(byAccount.rows.some((r) => r.code === '501'), false, '501 is excluded');
    assert.equal(byAccount.rows.find((r) => r.code === '514').amount, 1067);
    const categories = report.sections.find((s) => s.key === 'expenses_by_category');
    assert.deepEqual(categories.rows.map((r) => r.category).sort(), ['electricity', 'rent']);
    assert.ok(categories.rows.every((r) => r.category_ar));
    const monthly = report.sections.find((s) => s.key === 'expenses_monthly');
    assert.deepEqual(monthly.rows.map((r) => r.date), ['2026-01', '2026-02', '2026-03']);
    assert.equal(monthly.totals.amount, 4067);
    assert.ok(report.warnings.some((w) => w.includes('501')));
    assert.ok(report.warnings.some((w) => w.includes('514')));
  });

  it('annual purchases analysis reconciles purchases, journals and inventory movements by month/supplier/item', (t) => {
    const sys = makeSys(t);
    seedPerformanceYear(sys);
    const report = sys.getAnnualReport('annual_purchases_analysis', { fiscal_year: 2026 });
    assert.equal(report.totals.amount, 17000);
    assert.equal(report.totals.purchase_journal, 17000);
    assert.equal(report.totals.purchase_movements, 17000);
    assert.equal(report.totals.journal_difference, 0);
    assert.equal(report.totals.movement_difference, 0);
    const monthly = report.sections.find((s) => s.key === 'purchases_monthly');
    assert.equal(monthly.rows[0].amount, 10000);
    assert.equal(monthly.rows[0].cash, 10000);
    assert.equal(monthly.rows[1].amount, 7000);
    assert.equal(monthly.rows[1].credit, 7000);
    const suppliers = report.sections.find((s) => s.key === 'purchases_by_supplier');
    assert.equal(suppliers.rows.find((r) => r.supplier === 'مورد أ').amount, 10000);
    assert.equal(suppliers.rows.find((r) => r.supplier === 'مورد ب').amount, 7000);
    const items = report.sections.find((s) => s.key === 'purchases_by_item');
    const flour = items.rows.find((r) => r.item_name === 'طحين');
    assert.equal(flour.quantity, 15);
    assert.equal(flour.amount, 16000);
    assert.equal(flour.average_unit_cost, 1067);
    assert.ok(report.notes_ar.includes('مطابقة'));
    assert.ok(report.warnings.some((w) => w.includes('المشتريات')));
  });

  it('annual wastage analysis separates journaled cost (514) from estimated non-journaled value', (t) => {
    const sys = makeSys(t);
    seedPerformanceYear(sys);
    const report = sys.getAnnualReport('annual_wastage_analysis', { fiscal_year: 2026 });
    assert.equal(report.totals.journaled_total, 1067);
    assert.equal(report.totals.estimated_total, 1500);
    assert.equal(report.totals.ledger_514, 1067);
    assert.equal(report.totals.movements_cost, 1067);
    assert.equal(report.totals.difference, 0);
    assert.equal(report.totals.movement_difference, 0);
    assert.equal(report.totals.entries_count, 2);
    assert.equal(report.totals.lines_count, 2);

    const categories = report.sections.find((s) => s.key === 'wastage_by_category');
    const dough = categories.rows.find((r) => r.category === 'dough_loss');
    assert.equal(dough.journaled_cost, 1067);
    assert.equal(dough.estimated_value, 0);
    assert.equal(dough.category_ar, 'فقدان / تلف عجين');
    const bread = categories.rows.find((r) => r.category === 'bad_quality');
    assert.equal(bread.journaled_cost, 0);
    assert.equal(bread.estimated_value, 1500);
    const monthly = report.sections.find((s) => s.key === 'wastage_monthly');
    assert.equal(monthly.rows[0].date, '2026-03');
    assert.equal(monthly.rows[0].journaled_cost, 1067);
    const items = report.sections.find((s) => s.key === 'wastage_by_item_unit');
    assert.equal(items.rows.length, 2);
    assert.ok(report.warnings.some((w) => w.includes('تقديرية')));
    assert.ok(report.warnings.some((w) => w.includes('514')));
    assert.ok(report.warnings.some((w) => w.includes('501')));
  });

  it('monthly financial trend sums to annual P&L, shows cash balances, and keeps memo data separate', (t) => {
    const sys = makeSys(t);
    seedPerformanceYear(sys);
    const report = sys.getAnnualReport('monthly_financial_trend', { fiscal_year: 2026 });
    const trend = report.sections.find((s) => s.key === 'monthly_ledger_trend');
    assert.equal(trend.rows.length, 12, 'trend covers every month of the fiscal year');
    assert.deepEqual(trend.rows.slice(0, 3).map((r) => r.date), ['2026-01', '2026-02', '2026-03']);
    assert.equal(trend.rows[0].sales_revenue, 10000);
    assert.equal(trend.rows[0].cogs, 0);
    assert.equal(trend.rows[0].operating_expenses, 1000);
    assert.equal(trend.rows[0].net_result, 9000);
    assert.equal(trend.rows[0].gross_margin, null, 'margin hidden without recorded 501');
    assert.equal(trend.rows[1].sales_revenue, 10000);
    assert.equal(trend.rows[1].cogs, 2134);
    assert.equal(trend.rows[1].net_result, 5866);
    assert.equal(trend.rows[1].gross_margin, 78.66);
    assert.equal(trend.rows[2].net_result, -1067);
    assert.equal(trend.rows[2].gross_margin, null);

    assert.equal(trend.totals.sales_revenue, 20000);
    assert.equal(trend.totals.cogs, 2134);
    assert.equal(trend.totals.operating_expenses, 4067);
    assert.equal(trend.totals.net_result, 13799);
    const yearPnl = sys.getAnnualReport('annual_profit_and_loss', { fiscal_year: 2026 });
    assert.equal(trend.totals.sales_revenue, yearPnl.totals.sales_revenue);
    assert.equal(trend.totals.cogs, yearPnl.totals.cogs);
    assert.equal(trend.totals.operating_expenses, yearPnl.totals.operating_expenses);
    assert.equal(trend.totals.net_result, yearPnl.totals.net_result);

    const memo = report.sections.find((s) => s.key === 'monthly_memo_operations');
    assert.equal(memo.totals.memo_sales_records, 20000);
    assert.equal(memo.totals.memo_purchases, 17000);
    assert.equal(memo.totals.memo_expenses, 3000);
    assert.equal(memo.totals.memo_wastage, 1067);
    assert.ok(report.warnings.some((w) => w.includes('501')));
    assert.ok(Array.isArray(report.warnings) && report.warnings.some((w) => w.includes('مرجعية')));
    assertIntegrity(sys);
  });
});
