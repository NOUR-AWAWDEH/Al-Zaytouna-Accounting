import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  makeSys, makeTempContext, executeCommand, executeCommandRaw, assertArabic, assertIntegrity,
  assertSingleJournal, throwsCode, creditBalance,
} from './helpers.mjs';

const SALE_DATE = '2026-12-30';

function closeDay(sys, date, actualBalance) {
  return sys.closeCashSession({ date, actual_balance: actualBalance, difference_note: '' });
}

describe('Fiscal year-end closing', () => {
  it('closes 2026 profit into 303 with one balanced journal and preserves P&L/locks', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: SALE_DATE, amount: 10000, payment_method: 'cash' });
    sys.createFunding({
      date: SALE_DATE, source_name: 'دعم عائلي', amount: 1000, funding_type: 'family_support',
    });
    sys.createExpense({ date: SALE_DATE, category: 'electricity', amount: 2000, payment_method: 'cash' });
    sys.createWithdrawal({ date: SALE_DATE, withdrawal_type: 'owner_personal', amount: 1000 });
    closeDay(sys, SALE_DATE, 8000);

    const cashBefore = sys.getCashBalance(SALE_DATE);
    const sessionsBefore = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM cash_sessions').get().c);
    const movementsBefore = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get().c);
    const journalsBefore = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c);

    const dashboardBefore = sys.getDashboard('2027-01-01');
    assert.deepEqual(dashboardBefore.fiscal_years_pending_close, [2026]);
    assert.equal(dashboardBefore.current_fiscal_year.year, 2027);

    const preview = sys.getFiscalYearClosePreview(2026);
    assertArabic(preview.fiscal_year.status === 'open' ? 'مفتوحة' : 'مغلقة');
    assert.equal(preview.total_revenue, 11000);
    assert.equal(preview.total_expenses, 2000);
    assert.equal(preview.net_result, 9000);
    assert.equal(preview.can_close, true);
    assert.equal(preview.closing_lines.length, 4);
    assert.equal(preview.totals.debit, preview.totals.credit);

    const result = sys.closeFiscalYear({ year: 2026, notes: 'إقفال سنة الاختبار' });
    assert.equal(result.fiscal_year.status, 'closed');
    assert.equal(result.zero_activity, false);
    assert.ok(result.closing_journal_entry_id);

    assertSingleJournal(sys, 'year_end_close', 2026, [
      { accountCode: '401', debit: 10000 },
      { accountCode: '402', debit: 1000 },
      { accountCode: '503', credit: 2000 },
      { accountCode: '303', credit: 9000 },
    ]);
    assert.equal(creditBalance(sys, '303'), 9000);
    assert.equal(creditBalance(sys, '401'), 0);
    assert.equal(creditBalance(sys, '402'), 0);
    assert.equal(creditBalance(sys, '503'), 0);
    assert.equal(sys.getCashBalance(SALE_DATE), cashBefore);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM cash_sessions').get().c), sessionsBefore);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get().c), movementsBefore);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), journalsBefore + 1);

    // The closed year blocks all normal writes (including edits/voids and cash closes).
    throwsCode(() => sys.createSale({ date: '2026-12-31', amount: 1000 }), 'FISCAL_YEAR_CLOSED');
    throwsCode(() => sys.createExpense({ date: '2026-12-29', category: 'water', amount: 100 }), 'FISCAL_YEAR_CLOSED');
    const sale = sys.listSales()[0];
    throwsCode(() => sys.updateSale(sale.id, { amount: 12000 }), 'FISCAL_YEAR_CLOSED');
    throwsCode(() => sys.voidSale(sale.id, 'إلغاء'), 'FISCAL_YEAR_CLOSED');
    throwsCode(() => closeDay(sys, '2026-12-31', 0), 'FISCAL_YEAR_CLOSED');

    // New-year activity is allowed; duplicate closing is rejected.
    sys.createSale({ date: '2027-01-02', amount: 5000, payment_method: 'cash' });
    throwsCode(() => sys.closeFiscalYear({ year: 2026 }), 'FISCAL_YEAR_ALREADY_CLOSED');

    // Historical closed-year P&L remains period-bounded and excludes the closing entry.
    const pl2026 = sys.getReport('profit_and_loss', { fiscal_year: 2026 });
    assert.equal(pl2026.totals.revenue, 11000);
    assert.equal(pl2026.totals.expenses, 2000);
    assert.equal(pl2026.totals.net, 9000);
    const pl2027 = sys.getReport('profit_and_loss', { fiscal_year: 2027 });
    assert.equal(pl2027.totals.revenue, 5000);
    assert.equal(pl2027.totals.net, 5000);

    const fp2026 = sys.getReport('financial_position', { fiscal_year: 2026 });
    assert.equal(fp2026.totals.equation_balanced, true);
    assert.equal(fp2026.totals.assets, 8000);
    assert.equal(fp2026.totals.net_income, 0, 'closed-year result sits in 303 retained earnings');
    const fp2027 = sys.getReport('financial_position', { fiscal_year: 2027 });
    assert.equal(fp2027.totals.equation_balanced, true);
    assert.equal(fp2027.totals.assets, 13000);
    assert.equal(fp2027.totals.net_income, 5000);

    const dash2027 = sys.getDashboard('2027-06-30');
    assert.equal(dash2027.profit_and_loss.net, 5000, 'dashboard P&L is fiscal-year bound');
    assert.deepEqual(dash2027.fiscal_years_pending_close, []);

    const opening2027 = sys.getFiscalYearOpeningBalances(2027);
    assert.equal(opening2027.as_of, '2026-12-31');
    assert.equal(opening2027.totals.debit, opening2027.totals.credit);
    assert.equal(opening2027.rows.find((r) => r.code === '101').debit, 8000);
    assert.equal(opening2027.rows.find((r) => r.code === '303').credit, 9000);
    assert.equal(opening2027.rows.some((r) => r.type === 'revenue' || r.type === 'expense'), false);
    assertIntegrity(sys);
  });

  it('closes a loss year by debiting 303 and keeps the accounting equation balanced', (t) => {
    const sys = makeSys(t);
    sys.createFunding({ date: SALE_DATE, source_name: 'قرض عائلي', amount: 5000, funding_type: 'family_loan' });
    sys.createSale({ date: SALE_DATE, amount: 1000, payment_method: 'cash' });
    sys.createExpense({ date: SALE_DATE, category: 'rent', amount: 3000, payment_method: 'cash' });
    closeDay(sys, SALE_DATE, 3000);

    const preview = sys.getFiscalYearClosePreview(2026);
    assert.equal(preview.net_result, -2000);
    const result = sys.closeFiscalYear({ year: 2026 });
    assert.equal(result.zero_activity, false);

    assertSingleJournal(sys, 'year_end_close', 2026, [
      { accountCode: '401', debit: 1000 },
      { accountCode: '511', credit: 3000 },
      { accountCode: '303', debit: 2000 },
    ]);
    assert.equal(sys.getRawBalance('303'), 2000, 'loss is a debit balance on retained earnings');
    const pl = sys.getReport('profit_and_loss', { fiscal_year: 2026 });
    assert.equal(pl.totals.net, -2000);

    const fp = sys.getReport('financial_position', { fiscal_year: 2026 });
    assert.equal(fp.totals.equation_balanced, true);
    assert.equal(fp.totals.assets, 3000);
    assert.equal(fp.totals.liabilities, 5000);
    assert.equal(fp.totals.equity, -2000);
    assertIntegrity(sys);
  });

  it('allows a zero-activity year to close without posting a synthetic journal', (t) => {
    const sys = makeSys(t);
    const before = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c);
    const preview = sys.getFiscalYearClosePreview(2026);
    assert.equal(preview.closing_journal_required, false);
    assert.equal(preview.can_close, true);

    const result = sys.closeFiscalYear({ year: 2026 });
    assert.equal(result.zero_activity, true);
    assert.equal(result.closing_journal_entry_id, null);
    assert.equal(result.fiscal_year.status, 'closed');
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), before);
    throwsCode(() => sys.createSale({ date: '2026-12-31', amount: 500 }), 'FISCAL_YEAR_CLOSED');
    sys.createSale({ date: '2027-01-01', amount: 500 });
    assertIntegrity(sys);
  });

  it('blocks annual closing while cash-movement days remain unclosed, then succeeds after daily close', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: SALE_DATE, amount: 5000, payment_method: 'cash' });

    const preview = sys.getFiscalYearClosePreview(2026);
    assert.equal(preview.can_close, false);
    assert.deepEqual(preview.unclosed_cash_days.map((d) => d.date), [SALE_DATE]);
    throwsCode(() => sys.closeFiscalYear({ year: 2026 }), 'UNCLOSED_CASH_DAYS');
    assert.equal(sys.listFiscalYears().years.find((y) => y.year === 2026).status, 'open');
    assert.equal(Number(sys.rawDb.prepare("SELECT COUNT(*) AS c FROM journal_entries WHERE reference_type = 'year_end_close'").get().c), 0);

    closeDay(sys, SALE_DATE, 5000);
    assert.equal(sys.getFiscalYearClosePreview(2026).can_close, true);
    const result = sys.closeFiscalYear({ year: 2026 });
    assert.equal(result.fiscal_year.status, 'closed');
    assertIntegrity(sys);
  });

  it('enforces chronological closing order for prior open fiscal years', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-06-01', amount: 10000, payment_method: 'credit' });
    sys.createSale({ date: '2027-06-01', amount: 7000, payment_method: 'credit' });

    const preview2026 = sys.getFiscalYearClosePreview(2026, { today: '2028-01-01' });
    assert.equal(preview2026.can_close, true);
    throwsCode(
      () => sys.closeFiscalYear({ year: 2027 }, null, { today: '2028-01-01' }),
      'EARLIER_FISCAL_YEAR_OPEN',
    );
    const c2026 = sys.closeFiscalYear({ year: 2026 }, null, { today: '2028-01-01' });
    const c2027 = sys.closeFiscalYear({ year: 2027 }, null, { today: '2028-01-01' });
    assert.equal(c2026.closing_journal_entry_id > 0, true);
    assert.equal(c2027.closing_journal_entry_id > 0, true);
    assert.equal(creditBalance(sys, '303'), 17000);
    assertIntegrity(sys);
  });

  it('preserves inventory subledger equality with account 104 and does not post cash/inventory side effects', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: SALE_DATE, payment_method: 'cash',
      items: [{ item_name: 'دقيق', quantity: 10, unit_price: 1000 }],
    });
    sys.createSale({ date: SALE_DATE, amount: 20000, payment_method: 'cash' });
    closeDay(sys, SALE_DATE, 10000);
    const invBefore = sys.listInventory();
    const movementsBefore = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get().c);

    sys.closeFiscalYear({ year: 2026 });
    const invAfter = sys.listInventory();
    assert.deepEqual(invAfter, invBefore);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get().c), movementsBefore);
    assert.equal(Number(sys.rawDb.prepare('SELECT COALESCE(SUM(total_value),0) AS s FROM inventory_items').get().s), sys.getRawBalance('104'));
    assert.equal(sys.getRawBalance('104'), 10000);
    assertIntegrity(sys);
  });

  it('enforces owner-only closing in the core, records security audit and process log, and allows all roles to view', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('fiscal-auth.sqlite');
    const ownerCreds = {
      username: 'owner-fy', display_name: 'مالك السنة', password: 'owner-strong-password-fy',
    };
    const setup = executeCommandRaw(dbPath, 'auth_create_initial_owner', ownerCreds);
    assert.equal(setup.ok, true, setup.error?.message_ar);
    const owner = setup.data;
    const acc = executeCommandRaw(dbPath, 'create_user', {
      username: 'accountant-fy', display_name: 'محاسب', password: 'accountant-strong-password-fy', role: 'accountant',
    }, { accessToken: owner.access_token });
    assert.equal(acc.ok, true, acc.error?.message_ar);
    const reader = executeCommandRaw(dbPath, 'create_user', {
      username: 'reader-fy', display_name: 'قارئ', password: 'reader-strong-password-fy', role: 'read_only',
    }, { accessToken: owner.access_token });
    assert.equal(reader.ok, true, reader.error?.message_ar);
    const accLogin = executeCommandRaw(dbPath, 'auth_login', { username: 'accountant-fy', password: 'accountant-strong-password-fy' });
    const readerLogin = executeCommandRaw(dbPath, 'auth_login', { username: 'reader-fy', password: 'reader-strong-password-fy' });

    const sys = ctx.open('fiscal-auth.sqlite');
    sys.createSale({ date: SALE_DATE, amount: 10000, payment_method: 'credit' });
    sys.close();

    for (const token of [owner.access_token, accLogin.data.access_token, readerLogin.data.access_token]) {
      const listed = executeCommandRaw(dbPath, 'list_fiscal_years', {}, { accessToken: token });
      assert.equal(listed.ok, true, listed.error?.message_ar);
      const preview = executeCommandRaw(dbPath, 'get_fiscal_year_close_preview', { year: 2026 }, { accessToken: token });
      assert.equal(preview.ok, true, preview.error?.message_ar);
      const opening = executeCommandRaw(dbPath, 'get_fiscal_year_opening_balances', { year: 2027 }, { accessToken: token });
      assert.equal(opening.ok, true, opening.error?.message_ar);
    }

    for (const token of [accLogin.data.access_token, readerLogin.data.access_token]) {
      const denied = executeCommandRaw(dbPath, 'close_fiscal_year', { year: 2026 }, { accessToken: token });
      assert.equal(denied.ok, false);
      assert.equal(denied.error.code, 'PERMISSION_DENIED');
    }
    let check = ctx.open('fiscal-auth.sqlite');
    assert.equal(check.listFiscalYears().years.find((y) => y.year === 2026).status, 'open');
    check.close();

    const closed = executeCommandRaw(dbPath, 'close_fiscal_year', {
      year: 2026, notes: 'إقفال بواسطة المالك',
    }, { accessToken: owner.access_token });
    assert.equal(closed.ok, true, closed.error?.message_ar);
    assert.equal(closed.data.fiscal_year.status, 'closed');
    assert.equal(closed.data.fiscal_year.closed_by_user_id, owner.user.id);

    const finalSys = ctx.open('fiscal-auth.sqlite');
    const audit = finalSys.rawDb.prepare("SELECT * FROM auth_audit_log WHERE event_type = 'fiscal_year_closed'").get();
    assert.ok(audit);
    assert.equal(audit.user_id, owner.user.id);
    assert.equal(audit.success, 1);
    const metadata = JSON.parse(audit.metadata_json);
    assert.equal(metadata.fiscal_year, 2026);
    const log = finalSys.rawDb.prepare("SELECT * FROM process_log WHERE command = 'close_fiscal_year' AND level = 'info'").get();
    assert.ok(log);
    assert.equal(log.status, 'ok');
    assertIntegrity(finalSys);
  });

  it('allows the year-end closing entry on 12-31 even after that day cash session is closed', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: '2026-12-31', amount: 5000, payment_method: 'cash' });
    closeDay(sys, '2026-12-31', 5000);
    const preview = sys.getFiscalYearClosePreview(2026);
    assert.equal(preview.can_close, true);
    const result = sys.closeFiscalYear({ year: 2026 });
    assert.ok(result.closing_journal_entry_id);
    assertSingleJournal(sys, 'year_end_close', 2026, [
      { accountCode: '401', debit: 5000 },
      { accountCode: '303', credit: 5000 },
    ]);
    assertIntegrity(sys);
  });

  it('respects a partial first fiscal year when accounting_start_date is not January 1', (t) => {
    const sys = makeSys(t);
    sys.updateSettings({ accounting_start_date: '2026-07-01' });
    sys.createSale({ date: '2026-07-02', amount: 4000, payment_method: 'credit' });
    const years = sys.listFiscalYears().years;
    const fy2026 = years.find((y) => y.year === 2026);
    assert.equal(fy2026.year_start, '2026-07-01');
    assert.equal(fy2026.year_end, '2026-12-31');
    const pl = sys.getReport('profit_and_loss', { fiscal_year: 2026 });
    assert.equal(pl.period.from, '2026-07-01');
    assert.equal(pl.period.to, '2026-12-31');
    assert.equal(pl.totals.net, 4000);
    const result = sys.closeFiscalYear({ year: 2026 });
    assert.equal(result.fiscal_year.year_start, '2026-07-01');
    assert.equal(creditBalance(sys, '303'), 4000);
    assertIntegrity(sys);
  });

  it('migrates a pre-fiscal-year database safely, preserving journals and seeding account 303', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('legacy-fiscal.sqlite');
    let sys = ctx.open('legacy-fiscal.sqlite');
    sys.createSale({ date: SALE_DATE, amount: 9000, payment_method: 'credit' });
    const journalCount = Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c);
    sys.close();

    const raw = new DatabaseSync(dbPath);
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec('DROP TABLE fiscal_years');
    raw.exec("DELETE FROM accounts WHERE code = '303'");
    raw.close();

    sys = ctx.open('legacy-fiscal.sqlite');
    const table = sys.rawDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fiscal_years'").get();
    assert.ok(table, 'fiscal_years table created by safe migration');
    assert.ok(sys.rawDb.prepare("SELECT code FROM accounts WHERE code = '303'").get(), 'account 303 seeded');
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), journalCount);
    assert.equal(sys.listSales().length, 1);
    const preview = sys.getFiscalYearClosePreview(2026);
    assert.equal(preview.net_result, 9000);
    const result = sys.closeFiscalYear({ year: 2026 });
    assert.equal(result.fiscal_year.status, 'closed');
    assertIntegrity(sys);
  });
});
