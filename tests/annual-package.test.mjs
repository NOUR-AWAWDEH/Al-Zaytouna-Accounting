import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSys, assertArabic, snapshotDb, assertIntegrity } from './helpers.mjs';
import { buildAnnualReportCsv } from '../src/utils/reportUtils.js';

const D = '2026-03-15';

function seedYear(sys) {
  sys.createSale({ date: D, amount: 30000, payment_method: 'cash', product_name: 'مناقيش' });
  sys.createSale({ date: '2026-03-16', amount: 2000, payment_method: 'credit' });
  sys.createFunding({ date: D, source_name: 'دعم', amount: 500, funding_type: 'family_support' });
  sys.createPurchase({
    date: D, supplier: 'مورد', payment_method: 'cash',
    items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
  });
  sys.createCogsEntry({ date: D, items: [{ item_name: 'طحين', quantity: 2 }] });
  sys.createWastageEntry({
    date: D, category: 'dough_loss',
    items: [{ item_name: 'طحين', quantity: 1, unit_name: 'كغ' }],
  });
  sys.createExpense({ date: D, category: 'rent', amount: 1000, payment_method: 'cash' });
  sys.createWithdrawal({ date: D, withdrawal_type: 'owner_personal', amount: 500, beneficiary: 'المالك' });
  sys.closeCashSession({ date: D, actual_balance: sys.getCashBalance(D) });
}

describe('Annual package, summary, and CSV (Phase 6)', () => {
  it('summary aggregates core figures, checklist, and ratios without double counting', (t) => {
    const sys = makeSys(t);
    seedYear(sys);
    const before = snapshotDb(sys);

    const summary = sys.getAnnualReport('annual_summary', { fiscal_year: 2026 });
    assertArabic(summary.title_ar, 'title');
    assert.equal(summary.title_ar, 'ملخص السنة المالية');
    assert.equal(summary.totals.sales_revenue, 32000);
    assert.equal(summary.totals.cogs, 2000);
    assert.equal(summary.totals.gross_profit, 30000);
    assert.equal(summary.totals.other_income, 500);
    assert.equal(summary.totals.operating_expenses, 2000, 'rent 1000 + journaled wastage 1000');
    assert.equal(summary.totals.net_result, 28500);
    assert.equal(summary.totals.equation_balanced, true);
    assert.equal(summary.totals.ratios_total, 8);
    assert.equal(summary.totals.ratios_available + summary.totals.ratios_unavailable, 8);
    assert.equal(summary.totals.checklist_can_close === undefined, true);
    assert.ok(summary.sections.some((s) => s.title_ar === 'المؤشرات المالية السنوية'));
    const ratiosSection = summary.sections.find((s) => s.key === 'annual_ratios_summary');
    assert.equal(ratiosSection.rows.length, 8);
    assert.equal(ratiosSection.rows.some((r) => r.result.includes('غير متاح')), true);
    assert.equal(summary.ratios.length, 8);
    assert.ok(summary.auxiliary_proxy);
    assert.ok(summary.warnings.length > 0);
    assert.ok(summary.warnings.some((w) => w.includes('501')));
    assertArabic(summary.notes_ar, 'notes');
    assert.equal(summary.kpis.length >= 10, true);

    // Only fiscal-year metadata may be ensured by the checklist preview; accounting tables stay unchanged.
    assert.deepEqual(snapshotDb(sys), before);
  });

  it('generates all 19 detailed reports plus landing summary in the package', (t) => {
    const sys = makeSys(t);
    seedYear(sys);
    const pkg = sys.getAnnualPackage({ fiscal_year: 2026 });
    assert.equal(pkg.fiscal_year, 2026);
    assert.equal(pkg.reports.length, 19);
    assert.equal(pkg.summary.key, 'annual_summary');
    assert.equal(pkg.summary.title_ar, 'ملخص السنة المالية');

    const expectedKeys = [
      'annual_profit_and_loss', 'annual_financial_position', 'annual_trial_balance',
      'general_ledger', 'annual_cash_flow', 'statement_of_changes_in_equity', 'opening_balances',
      'annual_sales_analysis', 'annual_expense_analysis', 'annual_purchases_analysis',
      'annual_wastage_analysis', 'year_end_inventory_valuation', 'monthly_financial_trend',
      'annual_receivables', 'annual_payables_debts', 'annual_cash_reconciliation',
      'account_anomaly_review', 'year_end_checklist', 'annual_financial_ratios',
    ];
    assert.deepEqual(pkg.reports.map((r) => r.key), expectedKeys);
    for (const report of [pkg.summary, ...pkg.reports]) {
      assertArabic(report.title_ar, report.key);
      assert.equal(report.fiscal_year, 2026);
      assert.deepEqual(report.period, { from: '2026-01-01', to: '2026-12-31' });
      assert.ok(Array.isArray(report.sections) && report.sections.length > 0, `${report.key} sections`);
      assert.ok(Array.isArray(report.warnings));
      assertArabic(report.notes_ar, `${report.key} notes`);
      assert.ok(report.status_ar);
      for (const sec of report.sections) {
        assertArabic(sec.title_ar, `${report.key}/${sec.key}`);
        assert.ok(Array.isArray(sec.columns));
        assert.ok(Array.isArray(sec.rows));
      }
    }
    assertIntegrity(sys);
  });

  it('builds annual CSV with BOM, all sections, Arabic headers, exact decimal NIS, warnings and ratio reasons', (t) => {
    const sys = makeSys(t);
    seedYear(sys);

    const ratiosReport = sys.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 });
    const ratiosCsv = buildAnnualReportCsv(ratiosReport, 'الزيتونة للمعجنات', '2026');
    assert.ok(ratiosCsv.startsWith('\uFEFF'), 'CSV must include UTF-8 BOM');
    assert.ok(ratiosCsv.includes('المؤشرات المالية السنوية'));
    assert.ok(ratiosCsv.includes('نسبة التداول'));
    assert.ok(ratiosCsv.includes('غير متاح'));
    assert.ok(ratiosCsv.includes('أيام التشغيل الفعلية'));
    assert.ok(ratiosCsv.includes('تحذير جودة البيانات'));
    assert.ok(ratiosCsv.includes('مؤشر مساعد غير معتمد'));
    const unavailableLine = ratiosCsv.split('\r\n').find((line) => line.includes('نسبة التداول'));
    assert.ok(unavailableLine.includes('غير متاح'));
    assert.ok(unavailableLine.includes('تصنيف'));

    const cashFlow = sys.getAnnualReport('annual_cash_flow', { fiscal_year: 2026 });
    const cashCsv = buildAnnualReportCsv(cashFlow, 'الزيتونة للمعجنات', '2026');
    assert.ok(cashCsv.startsWith('\uFEFF'));
    for (const sec of cashFlow.sections) {
      assert.ok(cashCsv.includes(sec.title_ar), `missing section ${sec.key}`);
    }
    assert.ok(cashCsv.includes('تسويات النقدية — ليست تدفقات نقدية فعلية'));
    assert.ok(cashCsv.includes('مطابقة النقدية الدفترية مع آخر جرد فعلي والرصيد التقديري'));

    const pnl = sys.getAnnualReport('annual_profit_and_loss', { fiscal_year: 2026 });
    const pnlCsv = buildAnnualReportCsv(pnl, 'الزيتونة للمعجنات', '2026');
    // 32000 agorots = 320.00 NIS exported as exact decimal value "320".
    assert.ok(pnlCsv.includes('"320"'));
    assert.ok(pnlCsv.includes('قائمة الدخل السنوية'));
    assert.ok(pnlCsv.includes('مجمل الربح'));
    assert.ok(pnlCsv.includes('التحذيرات'));
    assert.ok(pnlCsv.includes('"السنة المالية","2026"'));
  });
});
