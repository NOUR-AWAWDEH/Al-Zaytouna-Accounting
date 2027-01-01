import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSys, assertArabic, snapshotDb } from './helpers.mjs';

const D = '2026-03-15';

function seedRatioYear(sys) {
  sys.createSale({ date: D, amount: 30000, payment_method: 'cash' });
  sys.createSale({ date: '2026-03-16', amount: 2000, payment_method: 'credit' });
  sys.createFunding({ date: D, source_name: 'دعم', amount: 500, funding_type: 'family_support' });
  sys.createPurchase({
    date: D, supplier: 'مورد', payment_method: 'cash',
    items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
  });
  sys.createCogsEntry({ date: D, items: [{ item_name: 'طحين', quantity: 2 }] });
  sys.createExpense({ date: D, category: 'rent', amount: 1000, payment_method: 'cash' });
  sys.createWithdrawal({ date: D, withdrawal_type: 'owner_personal', amount: 500, beneficiary: 'المالك' });
  sys.createWithdrawal({ date: D, withdrawal_type: 'family', amount: 300, beneficiary: 'العائلة' });
  sys.createWithdrawal({ date: D, withdrawal_type: 'family', amount: 700, beneficiary: 'أخ', recoverable: true });
}

describe('Annual financial ratios (Phase 4)', () => {
  it('calculates available ratios with formula, sources, explanation and warning; unavailable ratios are explicit', (t) => {
    const sys = makeSys(t);
    seedRatioYear(sys);

    const report = sys.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    assert.equal(report.ratios.length, 8);
    const byKey = Object.fromEntries(report.ratios.map((r) => [r.key, r]));
    for (const ratio of report.ratios) {
      assertArabic(ratio.name_ar, `${ratio.key} name`);
      assertArabic(ratio.formula_ar, `${ratio.key} formula`);
      assertArabic(ratio.sources_ar, `${ratio.key} sources`);
      assertArabic(ratio.explanation_ar, `${ratio.key} explanation`);
      assertArabic(ratio.warning_ar, `${ratio.key} warning`);
      assert.ok(ratio.status_ar === 'متاح' || ratio.status_ar === 'غير متاح');
      if (!ratio.available) {
        assert.equal(ratio.result, null);
        assert.equal(ratio.result_text, 'غير متاح');
        assertArabic(ratio.unavailable_reason_ar, `${ratio.key} reason`);
      }
    }

    // Sales: 32000; COGS 2000; gross 30000; other income 500; opex 1000; net 29500.
    assert.equal(byKey.sales_growth.available, false);
    assert.ok(byKey.sales_growth.unavailable_reason_ar.includes('مفتوحة'));

    assert.equal(byKey.gross_profit_margin.available, true);
    assert.equal(byKey.gross_profit_margin.result, 93.75);
    assert.ok(byKey.gross_profit_margin.warning_ar.includes('501'));
    assert.ok(byKey.gross_profit_margin.warning_ar.includes('402'));

    assert.equal(byKey.net_profit_margin.available, true);
    assert.equal(byKey.net_profit_margin.result, 92.19);
    assert.ok(byKey.net_profit_margin.warning_ar.includes('402'));

    assert.equal(byKey.operating_expense_ratio.available, true);
    assert.equal(byKey.operating_expense_ratio.result, 3.13);
    assert.ok(byKey.operating_expense_ratio.formula_ar.includes('502–514'));
    assert.ok(byKey.operating_expense_ratio.formula_ar.includes('باستثناء 501'));
    assert.ok(byKey.operating_expense_ratio.sources_ar.includes('401'));

    // Withdrawals exclude recoverable advance 700: 500 + 300 = 800 / 29500 = 2.71%.
    assert.equal(byKey.owner_withdrawals_ratio.available, true);
    assert.equal(byKey.owner_withdrawals_ratio.result, 2.71);
    assert.equal(byKey.owner_withdrawals_ratio.total_withdrawals, 800);
    assert.equal(byKey.owner_withdrawals_ratio.withdrawal_split.family_3021, 300);
    assert.ok(byKey.owner_withdrawals_ratio.warning_ar.includes('103/1031'));

    assert.equal(byKey.current_ratio.available, false);
    assert.ok(byKey.current_ratio.formula_ar.includes('الأصول المتداولة'));
    assert.ok(byKey.current_ratio.unavailable_reason_ar.includes('تصنيف'));
    assert.ok(byKey.current_ratio.warning_ar.includes('لن يُعرض رقم تقريبي'));

    // Inventory: opening 0, closing 8000, average 4000; 2000 / 4000 = 0.5.
    assert.equal(byKey.inventory_turnover.available, true);
    assert.equal(byKey.inventory_turnover.result, 0.5);
    assert.equal(byKey.inventory_turnover.opening_book_inventory, 0);
    assert.equal(byKey.inventory_turnover.closing_book_inventory, 8000);
    assert.ok(byKey.inventory_turnover.warning_ar.includes('غير مؤكدة بجرد فعلي'));

    // Average daily sales official indicator always unavailable.
    assert.equal(byKey.average_daily_sales.available, false);
    assert.ok(byKey.average_daily_sales.formula_ar.includes('أيام التشغيل الفعلية'));
    assert.ok(byKey.average_daily_sales.unavailable_reason_ar.includes('أيام التشغيل الفعلية'));
    assert.ok(byKey.average_daily_sales.warning_ar.includes('المؤشر الرسمي غير متاح'));

    // Auxiliary proxy is separate, labelled not official, and never substitutes.
    const proxy = report.auxiliary_proxy;
    assert.ok(proxy.name_ar.includes('مؤشر مساعد غير معتمد'));
    assert.equal(proxy.is_official, false);
    assert.equal(proxy.available, true);
    assert.equal(proxy.total_sales, 32000);
    assert.equal(proxy.distinct_sale_dates, 2);
    assert.equal(proxy.result, 16000);
    assert.ok(proxy.warning_ar.includes('ليس عدد أيام التشغيل الفعلية'));
    assert.ok(report.sections.some((s) => s.key === 'auxiliary_proxy'));

    // Every report section row exposes the required fields.
    const table = report.sections.find((s) => s.key === 'annual_ratios');
    assert.equal(table.rows.length, 8);
    assert.equal(table.rows.every((r) => r.formula && r.sources && r.explanation && r.warning), true);
    assert.equal(report.totals.ratios_count, 8);
    assert.equal(report.totals.available_count, 5);
    assert.equal(report.totals.unavailable_count, 3);
    assert.ok(report.warnings.some((w) => w.includes('مفتوحة أو جزئية')));
  });

  it('returns unavailable margins, withdrawals ratio and turnover when 501 has no recorded COGS', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: D, amount: 10000, payment_method: 'cash' });
    const report = sys.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 });
    const byKey = Object.fromEntries(report.ratios.map((r) => [r.key, r]));

    assert.equal(byKey.gross_profit_margin.available, false);
    assert.ok(byKey.gross_profit_margin.unavailable_reason_ar.includes('501'));
    assert.equal(byKey.net_profit_margin.available, false);
    assert.ok(byKey.net_profit_margin.unavailable_reason_ar.includes('501'));
    assert.equal(byKey.owner_withdrawals_ratio.available, false);
    assert.ok(byKey.owner_withdrawals_ratio.unavailable_reason_ar.includes('501'));
    assert.equal(byKey.inventory_turnover.available, false);
    assert.equal(byKey.operating_expense_ratio.available, true, 'does not require COGS');
    assert.equal(byKey.operating_expense_ratio.result, 0);
    assert.ok(report.warnings.some((w) => w.includes('501')));
  });

  it('returns unavailable owner withdrawals ratio when net profit is zero or negative', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: D, amount: 5000, payment_method: 'cash' });
    sys.createPurchase({
      date: D, supplier: 'مورد', payment_method: 'cash',
      items: [{ item_name: 'دقيق', quantity: 10, unit_price: 1000 }],
    });
    sys.createCogsEntry({ date: D, items: [{ item_name: 'دقيق', quantity: 8 }] }); // 8000 > 5000 => loss
    const report = sys.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 });
    const withdrawalRatio = report.ratios.find((r) => r.key === 'owner_withdrawals_ratio');
    assert.equal(withdrawalRatio.available, false);
    assert.ok(withdrawalRatio.unavailable_reason_ar.includes('صافي الربح صفر أو سالب'));
    // Negative net margin is still shown when 401 > 0 and 501 > 0.
    const netMargin = report.ratios.find((r) => r.key === 'net_profit_margin');
    assert.equal(netMargin.available, true);
    assert.ok(netMargin.result < 0);
  });

  it('calculates sales growth only with two comparable closed full years and positive prior revenue', (t) => {
    // Available: 2025 and 2026 both closed and full.
    const sys = makeSys(t);
    sys.updateSettings({ accounting_start_date: '2025-01-01' });
    sys.createSale({ date: '2025-12-30', amount: 10000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2025-12-30', actual_balance: 10000 });
    sys.closeFiscalYear({ year: 2025 });
    sys.createSale({ date: '2026-12-30', amount: 15000, payment_method: 'cash' });
    sys.closeCashSession({ date: '2026-12-30', actual_balance: 25000 });
    sys.closeFiscalYear({ year: 2026 });
    const ratios = sys.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 }).ratios;
    const growth = ratios.find((r) => r.key === 'sales_growth');
    assert.equal(growth.available, true);
    assert.equal(growth.result, 50);
    assert.equal(growth.prior_sales_revenue, 10000);

    // Missing prior year (first year closes fine) => unavailable.
    const sysFirst = makeSys(t);
    sysFirst.createSale({ date: '2026-12-30', amount: 5000, payment_method: 'cash' });
    sysFirst.closeCashSession({ date: '2026-12-30', actual_balance: 5000 });
    sysFirst.closeFiscalYear({ year: 2026 });
    const growthFirst = sysFirst.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 })
      .ratios.find((r) => r.key === 'sales_growth');
    assert.equal(growthFirst.available, false);
    assert.ok(growthFirst.unavailable_reason_ar.includes('لا توجد سنة مالية سابقة'));

    // Prior year with zero 401 (only a loan, zero activity close) => unavailable.
    const sysZero = makeSys(t);
    sysZero.updateSettings({ accounting_start_date: '2025-01-01' });
    sysZero.createFunding({ date: '2025-12-30', source_name: 'قرض', amount: 5000, funding_type: 'family_loan' });
    sysZero.closeCashSession({ date: '2025-12-30', actual_balance: 5000 });
    sysZero.closeFiscalYear({ year: 2025 });
    sysZero.createSale({ date: '2026-12-30', amount: 5000, payment_method: 'cash' });
    sysZero.closeCashSession({ date: '2026-12-30', actual_balance: 10000 });
    sysZero.closeFiscalYear({ year: 2026 });
    const growthZero = sysZero.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 })
      .ratios.find((r) => r.key === 'sales_growth');
    assert.equal(growthZero.available, false);
    assert.ok(growthZero.unavailable_reason_ar.includes('السابقة غير موجبة'));

    // Prior year partial (accounting start mid-2025) => unavailable.
    const sysPartial = makeSys(t);
    sysPartial.updateSettings({ accounting_start_date: '2025-07-01' });
    sysPartial.createSale({ date: '2025-12-30', amount: 10000, payment_method: 'cash' });
    sysPartial.closeCashSession({ date: '2025-12-30', actual_balance: 10000 });
    sysPartial.closeFiscalYear({ year: 2025 });
    sysPartial.createSale({ date: '2026-12-30', amount: 15000, payment_method: 'cash' });
    sysPartial.closeCashSession({ date: '2026-12-30', actual_balance: 25000 });
    sysPartial.closeFiscalYear({ year: 2026 });
    const growthPartial = sysPartial.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 })
      .ratios.find((r) => r.key === 'sales_growth');
    assert.equal(growthPartial.available, false);
    assert.ok(growthPartial.unavailable_reason_ar.includes('السابقة جزئية'));

    // Current year partial => unavailable.
    const sysCurrentPartial = makeSys(t);
    sysCurrentPartial.updateSettings({ accounting_start_date: '2026-07-01' });
    const currentPartial = sysCurrentPartial.getAnnualReport('annual_financial_ratios', { fiscal_year: 2026 })
      .ratios.find((r) => r.key === 'sales_growth');
    assert.equal(currentPartial.available, false);
    assert.ok(currentPartial.unavailable_reason_ar.includes('جزئية'));
  });

  it('anomaly review is read-only, Arabic, and reports integrity and reconciliation checks', (t) => {
    const sys = makeSys(t);
    seedRatioYear(sys);
    const before = snapshotDb(sys);
    const report = sys.getAnnualReport('account_anomaly_review', { fiscal_year: 2026 });
    assertArabic(report.title_ar, 'title');
    const checks = report.sections[0].rows;
    assert.ok(checks.length >= 12);
    const consistency = checks.find((c) => c.check.includes('توازن جميع القيود'));
    assert.equal(consistency.status, 'ok');
    const salesCheck = checks.find((c) => c.check.includes('سجلات المبيعات'));
    assert.equal(salesCheck.status, 'ok');
    const invCheck = checks.find((c) => c.check.includes('السجل الفرعي للمخزون'));
    assert.equal(invCheck.status, 'ok');
    assert.ok(checks.find((c) => c.check.includes('لا يوجد جرد نقدي فعلي') || c.status === 'warning'));
    assert.ok(report.totals.warning_count > 0, 'no cash count and missing COGS produce warnings');
    assert.ok(report.notes_ar.includes('لا تضيف موانع إقفال'));
    assert.ok(report.totals.has_warnings === true);
    assert.deepEqual(snapshotDb(sys), before, 'anomaly review must not modify data');
  });

  it('year-end checklist reuses preview, warns without adding close blockers, and stays read-only', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-12-30', amount: 10000, payment_method: 'cash' });
    sys.createPurchase({
      date: '2026-12-29', supplier: 'مورد آجل', payment_method: 'credit',
      items: [{ item_name: 'سكر', quantity: 1, unit_price: 1000 }],
    });
    sys.closeCashSession({ date: '2026-12-30', actual_balance: 10000 });
    const before = snapshotDb(sys);

    const preview = sys.getFiscalYearClosePreview(2026);
    assert.equal(preview.can_close, true);
    const checklist = sys.getAnnualReport('year_end_checklist', { fiscal_year: 2026 });
    assertArabic(checklist.title_ar, 'title');
    assert.equal(checklist.totals.can_close, true, 'warnings do not block closing');
    assert.equal(checklist.totals.already_closed, false);
    assert.equal(checklist.totals.blocker_count, 0);
    assert.ok(checklist.totals.warning_count > 0, 'missing COGS and due-date warnings exist');
    assert.ok(checklist.warnings.some((w) => w.includes('501')));
    assert.ok(checklist.notes_ar.includes('لا تضيف موانع إقفال جديدة'));
    assert.ok(checklist.preview_summary.can_close === preview.can_close);
    assert.deepEqual(snapshotDb(sys), before, 'checklist must not modify data');

    // Existing system blocker (unclosed cash day) is shown as a blocker, unchanged from preview.
    const sysBlocked = makeSys(t);
    sysBlocked.createSale({ date: '2026-12-30', amount: 5000, payment_method: 'cash' });
    const blockedChecklist = sysBlocked.getAnnualReport('year_end_checklist', { fiscal_year: 2026 });
    assert.equal(blockedChecklist.totals.can_close, false);
    assert.ok(blockedChecklist.totals.blocker_count >= 1);
    assert.ok(blockedChecklist.system_blockers.some((b) => b.includes('نقدية')));
    assert.ok(blockedChecklist.preview_summary.unclosed_cash_days.length >= 1);
  });
});
