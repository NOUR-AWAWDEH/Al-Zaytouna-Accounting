import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  makeSys, makeTempContext, executeCommand, assertArabic, assertIntegrity, assertSingleJournal, reportToCsv,
} from './helpers.mjs';

const RANGE = { preset: 'custom', from: '2027-01-01', to: '2027-12-31' };
const JAN = { preset: 'custom', from: '2027-01-01', to: '2027-01-31' };
const FEB = { preset: 'custom', from: '2027-02-01', to: '2027-02-28' };

describe('Deferred report enhancements', () => {
  it('exposes all 17 reports and generates each one from the database', (t) => {
    const sys = makeSys(t);
    const keys = sys.REPORT_LIST.map((r) => r.key);
    for (const key of ['sales_breakdown', 'supplier_purchases', 'creditor_statement', 'profit_and_loss']) {
      assert.ok(keys.includes(key), `missing report ${key}`);
    }
    for (const entry of sys.REPORT_LIST) assertArabic(entry.title_ar, entry.key);
    const all = sys.getAllReports(JAN);
    assert.equal(all.length, 17);
    for (const report of all) {
      assertArabic(report.title_ar, report.key);
      assert.ok(Array.isArray(report.columns) && Array.isArray(report.rows));
      assert.equal(report.key, sys.REPORT_LIST.find((r) => r.key === report.key).key);
      assert.ok(reportToCsv(report).startsWith('\uFEFF'), `CSV for ${report.key} has UTF-8 BOM`);
    }
    const dispatchContext = makeTempContext(t);
    assert.equal(executeCommand(dispatchContext.path('report-dispatch.sqlite'), 'get_report_list').data.length, 17);
  });

  it('sales_breakdown lists individual non-voided sales with cash/credit totals and date filter', (t) => {
    const sys = makeSys(t);
    const s1 = sys.createSale({ date: '2027-01-05', amount: 25000, payment_method: 'cash', notes: 'بيع صباحي' });
    sys.createSale({ date: '2027-01-06', amount: 12000, payment_method: 'credit' });
    sys.createSale({ date: '2027-02-02', amount: 9000, payment_method: 'cash' });
    sys.voidSale(s1.id, 'خطأ إدخال');

    const jan = sys.getReport('sales_breakdown', JAN);
    assert.equal(jan.key, 'sales_breakdown');
    assertArabic(jan.title_ar);
    assert.equal(jan.rows.length, 1, 'voided and out-of-range sales excluded');
    assert.equal(jan.rows[0].amount, 12000);
    assert.equal(jan.rows[0].type, 'بالآجل');
    assert.equal(jan.totals.amount, 12000);
    assert.equal(jan.totals.cash, 0);
    assert.equal(jan.totals.credit, 12000);
    assert.equal(jan.totals.count, 1);

    const all = sys.getReport('sales_breakdown', RANGE);
    assert.equal(all.rows.length, 2);
    assert.equal(all.totals.amount, 21000);
    assert.equal(all.totals.cash, 9000);
    assert.equal(all.totals.credit, 12000);
    assert.ok(reportToCsv(all).includes('بيع'), 'CSV export works');
    assertIntegrity(sys);
  });

  it('periodic P&L uses gross profit 401 - 501, shows 402 separately, and matches annual net profit', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2027-01-03', supplier: 'مورد', payment_method: 'cash',
      items: [{ item_name: 'دقيق', quantity: 10, unit_price: 1000 }],
    });
    sys.createSale({ date: '2027-01-04', amount: 30000, payment_method: 'cash' });
    sys.createSale({ date: '2027-01-05', amount: 5000, payment_method: 'credit' });
    sys.createFunding({ date: '2027-01-06', source_name: 'دعم', amount: 4000, funding_type: 'family_support' });
    sys.createCogsEntry({ date: '2027-01-07', items: [{ item_name: 'دقيق', quantity: 3 }] });
    sys.createExpense({ date: '2027-01-08', category: 'electricity', amount: 2000, payment_method: 'cash' });

    const periodic = sys.getReport('profit_and_loss', { fiscal_year: 2027 });
    const annual = sys.getAnnualReport('annual_profit_and_loss', { fiscal_year: 2027 });

    assert.equal(periodic.totals.sales_revenue, 35000);
    assert.equal(periodic.totals.cogs, 3000);
    assert.equal(periodic.totals.gross_profit, 32000, 'gross profit excludes 402 other income');
    assert.equal(periodic.totals.other_income, 4000);
    assert.equal(periodic.totals.operating_expenses, 2000);
    assert.equal(periodic.totals.operating_result, 30000);
    assert.equal(periodic.totals.net, 34000);
    assert.equal(periodic.totals.net, annual.totals.net_result, 'periodic and annual net profit match');
    assert.equal(periodic.totals.gross_profit, annual.totals.gross_profit);
    assert.equal(periodic.totals.other_income, annual.totals.other_income);

    assert.ok(periodic.rows.some((r) => r.code === '401' && r.amount === 35000));
    assert.ok(periodic.rows.some((r) => r.code === '402' && r.amount === 4000));
    assert.ok(periodic.rows.some((r) => r.code === '501' && r.amount === 3000));
    const grossIdx = periodic.rows.findIndex((r) => r.section === 'مجمل الربح');
    const otherIdx = periodic.rows.findIndex((r) => r.code === '402');
    const opExIdx = periodic.rows.findIndex((r) => r.code === '503');
    const netIdx = periodic.rows.findIndex((r) => r.section === 'النتيجة');
    assert.ok(grossIdx >= 0 && otherIdx > grossIdx, '402 must appear below gross profit');
    assert.ok(opExIdx > otherIdx, 'operating expenses are listed after other income and gross profit');
    assert.ok(netIdx > otherIdx, 'net result comes after other income');
    assert.ok(reportToCsv(periodic).includes('مجمل الربح'));
    assertIntegrity(sys);
  });

  it('supplier_purchases aggregates non-voided purchases by supplier with cash/credit split', (t) => {
    const sys = makeSys(t);
    const p1 = sys.createPurchase({
      date: '2027-01-04', supplier: 'مورد أ', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 2, unit_price: 10000 }],
    });
    sys.createPurchase({
      date: '2027-01-10', supplier: 'مورد أ', payment_method: 'credit',
      items: [{ item_name: 'سكر', quantity: 1, unit_price: 5000 }],
    });
    sys.createPurchase({
      date: '2027-01-12', supplier: 'مورد ب', payment_method: 'cash',
      items: [{ item_name: 'زيت', quantity: 1, unit_price: 7000 }],
    });
    sys.createPurchase({
      date: '2027-02-01', supplier: 'مورد ب', payment_method: 'cash',
      items: [{ item_name: 'زيت', quantity: 1, unit_price: 7000 }],
    });
    sys.voidPurchase(p1.id, 'إلغاء فاتورة');

    const jan = sys.getReport('supplier_purchases', JAN);
    assert.equal(jan.rows.length, 2);
    const a = jan.rows.find((r) => r.party === 'مورد أ');
    const b = jan.rows.find((r) => r.party === 'مورد ب');
    assert.equal(a.count, 1);
    assert.equal(a.cash, 0);
    assert.equal(a.credit, 5000);
    assert.equal(a.amount, 5000);
    assert.equal(b.count, 1);
    assert.equal(b.cash, 7000);
    assert.equal(jan.totals.amount, 12000);
    assert.equal(jan.totals.cash, 7000);
    assert.equal(jan.totals.credit, 5000);

    const feb = sys.getReport('supplier_purchases', FEB);
    assert.equal(feb.rows.length, 1);
    assert.equal(feb.rows[0].amount, 7000);
    assert.ok(reportToCsv(jan).includes('ملخص مشتريات الموردين'));
    assertIntegrity(sys);
  });

  it('creditor_statement works as a first-class report with date filters and running balance', (t) => {
    const sys = makeSys(t);
    sys.createLiability({
      date: '2027-01-05', creditor_name: 'دائن أ', debt_type: 'supplier',
      original_amount: 20000, notes: 'فاتورة أولى',
    });
    const l2 = sys.createLiability({
      date: '2027-02-03', creditor_name: 'دائن أ', debt_type: 'supplier',
      original_amount: 10000, notes: 'فاتورة ثانية',
    });
    sys.recordLiabilityPayment({ liability_id: l2.id, date: '2027-02-10', amount: 6000, payment_method: 'cash' });
    sys.createLiability({
      date: '2027-01-08', creditor_name: 'دائن ب', debt_type: 'loan',
      original_amount: 5000,
    });

    const summary = sys.getReport('creditor_statement', RANGE);
    assert.equal(summary.rows.length, 2, 'summary lists all creditors when none selected');
    assert.deepEqual(summary.meta.creditors, ['دائن أ', 'دائن ب']);
    assert.equal(summary.totals.outstanding, 29000);

    const feb = sys.getReport('creditor_statement', { ...FEB, creditor_name: 'دائن أ' });
    assert.equal(feb.rows.length, 2, 'only February activity shown');
    assert.equal(feb.totals.opening_balance, 20000, 'January liability brought forward');
    assert.equal(feb.totals.period_debit, 10000);
    assert.equal(feb.totals.period_credit, 6000);
    assert.equal(feb.totals.closing_balance, 24000);
    assert.equal(feb.rows[0].balance, 30000);
    assert.equal(feb.rows[1].balance, 24000);
    assert.equal(feb.meta.creditor_name, 'دائن أ');
    assert.ok(reportToCsv(feb).includes('الرصيد المتبقي'));
    assertIntegrity(sys);
  });

  it('manual COGS entry reduces inventory, posts Dr 501 / Cr 104, and updates P&L and financial position', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2027-01-03', supplier: 'مورد', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
    });
    sys.createSale({ date: '2027-01-04', amount: 18000, payment_method: 'cash' });
    sys.createExpense({ date: '2027-01-05', category: 'electricity', amount: 2000, payment_method: 'cash' });

    const before = sys.getReport('profit_and_loss', RANGE);
    assert.equal(before.totals.cogs, 0);
    assert.equal(before.totals.gross_profit, 18000);
    assert.equal(before.totals.net, 16000);
    assert.match(before.notes_ar, /تنبيه/);

    const items = sys.listInventory();
    assert.equal(items[0].quantity, 10);
    assert.equal(items[0].total_value, 10000);
    const entry = sys.createCogsEntry({
      date: '2027-01-06',
      items: [{ inventory_item_id: items[0].id, quantity: 4 }],
      notes: 'استهلاك إنتاج',
    });
    assert.equal(entry.total_cost, 4000);
    assert.equal(sys.listCogsEntries().length, 1);
    assertSingleJournal(sys, 'cogs_consumption', entry.id, [
      { accountCode: '501', debit: 4000 },
      { accountCode: '104', credit: 4000 },
    ]);

    const afterItems = sys.listInventory();
    assert.equal(afterItems[0].quantity, 6);
    assert.equal(afterItems[0].total_value, 6000);

    const after = sys.getReport('profit_and_loss', RANGE);
    assert.equal(after.totals.cogs, 4000);
    assert.equal(after.totals.gross_profit, 14000);
    assert.equal(after.totals.expenses, 6000);
    assert.equal(after.totals.net, 12000);
    assert.doesNotMatch(after.notes_ar, /تنبيه/);
    assert.ok(after.rows.some((r) => r.section === 'تكلفة البضاعة المباعة' && r.code === '501' && r.amount === 4000));

    const position = sys.getReport('financial_position', RANGE);
    assert.equal(position.totals.cogs, 4000);
    assert.equal(position.totals.equation_balanced, true);
    assert.equal(position.totals.assets, 18000 - 2000 - 4000, 'inventory reduced by COGS');
    assertIntegrity(sys);

    sys.voidCogsEntry(entry.id, 'تصحيح الكمية');
    assert.equal(sys.listCogsEntries().length, 0);
    assert.equal(sys.listInventory()[0].quantity, 10);
    assert.equal(sys.listInventory()[0].total_value, 10000);
    assert.equal(sys.getReport('profit_and_loss', RANGE).totals.net, 16000);
    assert.equal(activeCount(sys, 'cogs_consumption'), 0);
    assertIntegrity(sys);
  });

  it('COGS command dispatch works through executeCommand and validates stock limits', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('live.sqlite');
    const sys = ctx.open('live.sqlite');
    sys.createPurchase({
      date: '2027-01-03', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 2, unit_price: 1000 }],
    });
    const inv = sys.listInventory()[0];
    const ok = executeCommand(dbPath, 'create_cogs_entry', {
      date: '2027-01-04', items: [{ inventory_item_id: inv.id, quantity: 1 }],
    });
    assert.equal(ok.ok, true, JSON.stringify(ok.error));
    assert.equal(ok.data.total_cost, 1000);
    const listed = executeCommand(dbPath, 'list_cogs_entries');
    assert.equal(listed.data.length, 1);
    const report = executeCommand(dbPath, 'get_report', { key: 'sales_breakdown', options: JAN });
    assert.equal(report.ok, true);

    const tooMuch = executeCommand(dbPath, 'create_cogs_entry', {
      date: '2027-01-05', items: [{ inventory_item_id: inv.id, quantity: 2 }],
    });
    assert.equal(tooMuch.ok, false);
    assert.equal(tooMuch.error.code, 'INSUFFICIENT_INVENTORY');
    assert.equal(executeCommand(dbPath, 'list_cogs_entries').data.length, 1);

    const voided = executeCommand(dbPath, 'void_cogs_entry', { id: ok.data.id, reason: 'تصحيح' });
    assert.equal(voided.ok, true);
    assert.equal(executeCommand(dbPath, 'list_cogs_entries').data.length, 0);
    assertIntegrity(sys);
  });

  it('migrates an existing database whose inventory_movements predates cogs_entry_id', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('legacy.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE inventory_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_item_id INTEGER NOT NULL,
      purchase_item_id INTEGER,
      movement_type TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_cost INTEGER NOT NULL,
      total_cost INTEGER NOT NULL,
      movement_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    legacy.close();

    const sys = ctx.open('legacy.sqlite');
    const cols = sys.rawDb.prepare('PRAGMA table_info(inventory_movements)').all().map((c) => c.name);
    assert.ok(cols.includes('cogs_entry_id'), 'additive column migration applied');
    sys.createPurchase({
      date: '2027-01-03', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 3, unit_price: 1000 }],
    });
    const entry = sys.createCogsEntry({
      date: '2027-01-04', items: [{ inventory_item_id: sys.listInventory()[0].id, quantity: 1 }],
    });
    assert.equal(entry.total_cost, 1000);
    assert.equal(sys.listInventory()[0].quantity, 2);
    assertIntegrity(sys);
  });
});

function activeCount(sys, referenceType) {
  return sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE reference_type = ? AND is_voided = 0')
    .get(referenceType).c;
}
