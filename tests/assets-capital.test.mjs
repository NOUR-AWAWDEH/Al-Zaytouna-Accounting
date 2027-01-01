import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  executeCommandRaw, makeSys, makeTempContext, throwsCode,
  assertSingleJournal, activeJournalEntries, assertIntegrity, creditBalance,
} from './helpers.mjs';
import { createSystem } from '../src-core/index.js';

function raw(dbPath, command, payload = {}, accessToken = '') {
  return executeCommandRaw(dbPath, command, payload, { accessToken });
}

function setupUsers(dbPath) {
  const owner = raw(dbPath, 'auth_create_initial_owner', {
    username: 'assets-owner',
    display_name: 'مالك الأصول',
    password: 'owner-strong-password-123',
  });
  assert.equal(owner.ok, true, owner.error?.message_ar);
  const ownerToken = owner.data.access_token;
  const accountant = raw(dbPath, 'create_user', {
    username: 'assets-accountant',
    display_name: 'محاسب الأصول',
    password: 'accountant-strong-password-123',
    role: 'accountant',
  }, ownerToken);
  assert.equal(accountant.ok, true, accountant.error?.message_ar);
  const reader = raw(dbPath, 'create_user', {
    username: 'assets-reader',
    display_name: 'قارئ الأصول',
    password: 'reader-strong-password-123',
    role: 'read_only',
  }, ownerToken);
  assert.equal(reader.ok, true, reader.error?.message_ar);
  const accountantToken = raw(dbPath, 'auth_login', {
    username: 'assets-accountant',
    password: 'accountant-strong-password-123',
  }).data.access_token;
  const readerToken = raw(dbPath, 'auth_login', {
    username: 'assets-reader',
    password: 'reader-strong-password-123',
  }).data.access_token;
  return { ownerToken, accountantToken, readerToken };
}

function seedCash(sys, amount = 100000, date = '2026-01-05') {
  return sys.createFunding({ date, source_name: 'المالك', amount, funding_type: 'owner_capital' });
}

describe('Fixed assets & owner capital (الأصول ورأس المال)', () => {
  it('creates the fixed_assets table safely on legacy databases without altering existing data', (t) => {
    const ctx = makeTempContext(t);
    const fresh = createSystem(':memory:');
    assert.ok(fresh.rawDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fixed_assets'").get());
    fresh.close();

    const legacy = ctx.open('legacy-assets.sqlite');
    const sale = legacy.createSale({ date: '2026-01-05', amount: 10000, payment_method: 'cash' });
    const beforeTrial = JSON.stringify(legacy.getTrialBalance());
    legacy.rawDb.exec('DROP TABLE fixed_assets');
    legacy.close();

    const reopened = ctx.open('legacy-assets.sqlite');
    assert.ok(reopened.rawDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fixed_assets'").get());
    assert.equal(Number(reopened.rawDb.prepare('SELECT COUNT(*) AS c FROM sales').get().c), 1);
    assert.equal(Number(reopened.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), 1);
    assert.equal(Number(reopened.rawDb.prepare('SELECT COUNT(*) AS c FROM fixed_assets').get().c), 0);
    assert.equal(JSON.stringify(reopened.getTrialBalance()), beforeTrial);
    assert.equal(reopened.listSales({})[0].id, sale.id);
    assertIntegrity(reopened);
  });

  it('cash purchase posts Dr 105 / Cr 101 and never touches inventory (104)', (t) => {
    const sys = makeSys(t);
    seedCash(sys);
    const cashBefore = sys.getRawBalance('101');

    const asset = sys.createAsset({
      date: '2026-01-10', asset_name: 'فرن غاز', supplier: 'شركة التجهيزات',
      cost: 40000, acquisition_type: 'cash_purchase', notes: 'فرن المحل',
    });

    assertSingleJournal(sys, 'asset', asset.id, [
      { accountCode: '105', debit: 40000 },
      { accountCode: '101', credit: 40000 },
    ]);
    assert.equal(sys.getCashBalance('2026-01-10'), cashBefore - 40000);
    assert.equal(sys.getRawBalance('105'), 40000, 'equipment ledger balance');
    assert.equal(sys.getRawBalance('104'), 0, 'inventory untouched');
    assert.equal(sys.listInventory().length, 0, 'no inventory item created');
    assert.equal(creditBalance(sys, '501'), 0, 'no COGS effect');
    assert.deepEqual(sys.assetsSummary({}), {
      count: 1, total: 40000, cash_total: 40000, credit_total: 0, contribution_total: 0,
    });

    // Register total ties to the 105 ledger.
    const registerTotal = sys.listAssets({}).reduce((s, r) => s + Number(r.cost), 0);
    assert.equal(registerTotal, sys.getRawBalance('105'));
    assertIntegrity(sys);
  });

  it('credit purchase posts Dr 105 / Cr 201 with one linked supplier liability, cash unchanged', (t) => {
    const sys = makeSys(t);
    seedCash(sys, 50000);
    const cashBefore = sys.getRawBalance('101');

    const asset = sys.createAsset({
      date: '2026-01-12', asset_name: 'ثلاجة عرض', supplier: 'مورد الثلاجات',
      cost: 30000, acquisition_type: 'credit_purchase',
    });

    assertSingleJournal(sys, 'asset', asset.id, [
      { accountCode: '105', debit: 30000 },
      { accountCode: '201', credit: 30000 },
    ]);
    assert.equal(sys.getRawBalance('101'), cashBefore, 'cash unchanged on credit purchase');
    assert.equal(creditBalance(sys, '201'), 30000);

    const liabilities = sys.listLiabilities().filter((l) => l.source_type === 'asset' && l.source_id === asset.id);
    assert.equal(liabilities.length, 1, 'exactly one linked liability');
    assert.equal(liabilities[0].creditor_name, 'مورد الثلاجات');
    assert.equal(liabilities[0].account_code, '201');
    assert.equal(liabilities[0].debit_account_code, '105');
    assert.equal(liabilities[0].remaining_balance, 30000);

    // The linked liability can be paid through the normal payments flow.
    sys.recordLiabilityPayment({ liability_id: liabilities[0].id, date: '2026-02-01', amount: 10000, payment_method: 'cash' });
    assert.equal(sys.listLiabilities().find((l) => l.id === liabilities[0].id).remaining_balance, 20000);
    assert.deepEqual(sys.assetsSummary({}), {
      count: 1, total: 30000, cash_total: 0, credit_total: 30000, contribution_total: 0,
    });
    assertIntegrity(sys);
  });

  it('owner in-kind contribution posts Dr 105 / Cr 301 with no cash movement and no liability', (t) => {
    const sys = makeSys(t);
    seedCash(sys, 20000);
    const cashBefore = sys.getRawBalance('101');

    const asset = sys.createAsset({
      date: '2026-01-15', asset_name: 'خلاط عجين', supplier: 'المالك',
      cost: 25000, acquisition_type: 'owner_contribution', notes: 'من ممتلكات المالك الخاصة',
    });

    assertSingleJournal(sys, 'asset', asset.id, [
      { accountCode: '105', debit: 25000 },
      { accountCode: '301', credit: 25000 },
    ]);
    assert.equal(sys.getRawBalance('101'), cashBefore, 'cash untouched');
    assert.equal(sys.getRawBalance('105'), 25000);
    // 301 = cash capital (20000) + in-kind contribution (25000).
    assert.equal(creditBalance(sys, '301'), 45000);
    assert.equal(sys.listLiabilities().length, 0, 'contribution is not a liability');
    assert.deepEqual(sys.assetsSummary({}), {
      count: 1, total: 25000, cash_total: 0, credit_total: 0, contribution_total: 25000,
    });
    assertIntegrity(sys);
  });

  it('editing an asset voids and reposts once (no duplicate journal, old liability voided)', (t) => {
    const sys = makeSys(t);
    seedCash(sys, 200000);
    const asset = sys.createAsset({
      date: '2026-01-10', asset_name: 'فرن', supplier: 'مورد',
      cost: 50000, acquisition_type: 'credit_purchase',
    });
    assert.equal(sys.listLiabilities().filter((l) => l.source_type === 'asset').length, 1);

    // Change cost and switch credit -> cash.
    const updated = sys.updateAsset(asset.id, { cost: 60000, acquisition_type: 'cash_purchase' });
    assert.equal(updated.id, asset.id);
    assert.equal(updated.cost, 60000);
    assert.equal(updated.acquisition_type, 'cash_purchase');

    assertSingleJournal(sys, 'asset', asset.id, [
      { accountCode: '105', debit: 60000 },
      { accountCode: '101', credit: 60000 },
    ]);
    assert.equal(activeJournalEntries(sys, 'asset', asset.id).length, 1, 'exactly one active journal after edit');
    assert.equal(sys.getRawBalance('105'), 60000, '105 not doubled by the edit');
    assert.equal(sys.listLiabilities().filter((l) => l.source_type === 'asset' && l.is_voided === 0).length, 0, 'old credit liability voided');
    assert.equal(creditBalance(sys, '201'), 0);

    // Switch back to credit: a fresh linked liability is created once.
    sys.updateAsset(asset.id, { acquisition_type: 'credit_purchase', supplier: 'مورد آخر' });
    const activeLiabs = sys.listLiabilities().filter((l) => l.source_type === 'asset' && l.is_voided === 0);
    assert.equal(activeLiabs.length, 1);
    assert.equal(activeLiabs[0].creditor_name, 'مورد آخر');
    assert.equal(activeLiabs[0].remaining_balance, 60000);
    assert.equal(activeJournalEntries(sys, 'asset', asset.id).length, 1);
    assertIntegrity(sys);
  });

  it('voiding an asset reverses its journal and liability; double void is rejected', (t) => {
    const sys = makeSys(t);
    seedCash(sys, 100000);
    const cashAsset = sys.createAsset({
      date: '2026-01-10', asset_name: 'فرن', cost: 40000, acquisition_type: 'cash_purchase',
    });
    const creditAsset = sys.createAsset({
      date: '2026-01-11', asset_name: 'ثلاجة', supplier: 'مورد', cost: 30000, acquisition_type: 'credit_purchase',
    });
    const contribution = sys.createAsset({
      date: '2026-01-12', asset_name: 'خلاط', cost: 20000, acquisition_type: 'owner_contribution',
    });

    sys.voidAsset(cashAsset.id, 'تسجيل خاطئ');
    sys.voidAsset(creditAsset.id, 'تسجيل خاطئ');
    sys.voidAsset(contribution.id, 'تسجيل خاطئ');

    assert.equal(sys.getRawBalance('105'), 0, 'equipment balance fully reversed');
    assert.equal(creditBalance(sys, '201'), 0);
    assert.equal(creditBalance(sys, '301'), 100000, 'only the original cash capital remains');
    assert.equal(sys.listLiabilities().filter((l) => l.source_type === 'asset' && l.is_voided === 0).length, 0);
    assert.deepEqual(sys.assetsSummary({}), {
      count: 0, total: 0, cash_total: 0, credit_total: 0, contribution_total: 0,
    });
    assert.equal(sys.listAssets({}).length, 0, 'voided assets excluded from the active register');
    assert.equal(sys.listAssets({ includeVoided: true }).length, 3, 'voided rows kept as history');
    throwsCode(() => sys.voidAsset(cashAsset.id, 'مرة أخرى'), 'NOT_FOUND');
    assertIntegrity(sys);
  });

  it('rejects invalid asset inputs with Arabic errors and writes nothing', (t) => {
    const sys = makeSys(t);
    const base = { date: '2026-01-10', asset_name: 'فرن', cost: 10000, acquisition_type: 'cash_purchase' };
    const cases = [
      [{ ...base, asset_name: '' }, 'INVALID_ASSET_NAME'],
      [{ ...base, asset_name: '   ' }, 'INVALID_ASSET_NAME'],
      [{ ...base, asset_name: 'x'.repeat(201) }, 'INVALID_ASSET_NAME'],
      [{ ...base, cost: 0 }, 'INVALID_AMOUNT'],
      [{ ...base, cost: -500 }, 'INVALID_AMOUNT'],
      [{ ...base, cost: '10.999' }, 'INVALID_AMOUNT'],
      [{ ...base, acquisition_type: 'gift' }, 'INVALID_ACQUISITION_TYPE'],
      [{ date: '2026-01-10', asset_name: 'فرن', cost: 10000 }, 'INVALID_ACQUISITION_TYPE'],
      [{ ...base, date: '2025-12-31' }, 'BEFORE_START_DATE'],
    ];
    for (const [payload, code] of cases) {
      const err = throwsCode(() => sys.createAsset(payload), code);
      assert.match(err.messageAr, /[\u0600-\u06FF]/, `${code} message must be Arabic`);
    }
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM fixed_assets').get().c), 0);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), 0);
    assertIntegrity(sys);
  });

  it('respects the closed daily cash period (PERIOD_CLOSED) like purchases', (t) => {
    const sys = makeSys(t);
    seedCash(sys, 50000, '2026-01-05');
    sys.closeCashSession({
      date: '2026-01-05',
      actual_balance: sys.getCashPreview('2026-01-05').expected_closing_balance,
    });
    const err = throwsCode(() => sys.createAsset({
      date: '2026-01-05', asset_name: 'فرن متأخر', cost: 10000, acquisition_type: 'cash_purchase',
    }), 'PERIOD_CLOSED');
    assert.match(err.messageAr, /[\u0600-\u06FF]/);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM fixed_assets').get().c), 0);

    // A later open date still works.
    const asset = sys.createAsset({
      date: '2026-01-06', asset_name: 'فرن', cost: 10000, acquisition_type: 'cash_purchase',
    });
    assert.ok(asset.id > 0);
    assertIntegrity(sys);
  });

  it('annual cash flow classifies a cash asset purchase as investing; in-kind stays out', (t) => {
    const sys = makeSys(t);
    seedCash(sys, 500000, '2026-01-05');
    sys.createAsset({
      date: '2026-03-10', asset_name: 'فرن', cost: 120000, acquisition_type: 'cash_purchase',
    });
    sys.createAsset({
      date: '2026-03-11', asset_name: 'ثلاجة المالك', cost: 80000, acquisition_type: 'owner_contribution',
    });
    sys.createAsset({
      date: '2026-03-12', asset_name: 'خلاط آجل', supplier: 'مورد', cost: 50000, acquisition_type: 'credit_purchase',
    });

    const cf = sys.getAnnualReport('annual_cash_flow', { fiscal_year: 2026 });
    assert.equal(cf.totals.financing_inflow, 500000, 'cash capital is financing');
    assert.equal(cf.totals.investing_outflow, 120000, 'only the cash purchase is an investing outflow');
    const investingSection = cf.sections.find((s) => s.key === 'investing');
    const assetRow = investingSection.rows.find((r) => r.key === 'investing_assets');
    assert.equal(assetRow.outflow, 120000);
    assert.equal(cf.totals.unclassified_inflow ?? cf.totals.unclassifiedTotals?.inflow ?? 0, 0);
    assert.equal(cf.totals.ledger_difference, 0, 'cash flow still reconciles to ledger 101');
    assertIntegrity(sys);
  });

  it('owner cash capital via funding still posts Dr 101 / Cr 301 (capital tab engine)', (t) => {
    const sys = makeSys(t);
    // Opening capital dated the accounting start date.
    const opening = sys.createFunding({
      date: '2026-01-01', source_name: 'المالك', amount: 75000, funding_type: 'owner_capital', repayable: 0,
    });
    assertSingleJournal(sys, 'funding', opening.id, [
      { accountCode: '101', debit: 75000 },
      { accountCode: '301', credit: 75000 },
    ]);
    assert.equal(sys.getCashBalance('2026-01-01'), 75000);
    assert.equal(sys.listLiabilities().length, 0, 'capital is never a liability');

    // A later increase, then an edit that keeps a single active journal.
    const extra = sys.createFunding({
      date: '2026-06-01', source_name: 'المالك', amount: 25000, funding_type: 'owner_capital',
    });
    sys.updateFunding(extra.id, { amount: 30000 });
    assertSingleJournal(sys, 'funding', extra.id, [
      { accountCode: '101', debit: 30000 },
      { accountCode: '301', credit: 30000 },
    ]);
    assert.equal(creditBalance(sys, '301'), 105000);
    assert.deepEqual(sys.fundingSummary({}), {
      count: 2, total: 105000, repayable_total: 0, non_repayable_total: 105000,
    });
    assertIntegrity(sys);
  });

  it('enforces role permissions: read-only views assets, owner/accountant write, anonymous denied', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('assets-roles.sqlite');
    const { ownerToken, accountantToken, readerToken } = setupUsers(dbPath);
    const payload = {
      date: '2026-01-10', asset_name: 'فرن', supplier: 'مورد',
      cost: 10000, acquisition_type: 'credit_purchase',
    };

    // Read-only can list assets but cannot write or touch funding records.
    const readerList = raw(dbPath, 'list_assets', {}, readerToken);
    assert.equal(readerList.ok, true, readerList.error?.message_ar);
    assert.deepEqual(readerList.data, []);
    const readerCreate = raw(dbPath, 'create_asset', payload, readerToken);
    assert.equal(readerCreate.ok, false);
    assert.equal(readerCreate.error.code, 'PERMISSION_DENIED');
    const readerFunding = raw(dbPath, 'list_funding', {}, readerToken);
    assert.equal(readerFunding.ok, false);
    assert.equal(readerFunding.error.code, 'PERMISSION_DENIED', 'read-only has no access to funding (capital tab needs writer role)');

    // Accountant can create and edit.
    const created = raw(dbPath, 'create_asset', payload, accountantToken);
    assert.equal(created.ok, true, created.error?.message_ar);
    const updated = raw(dbPath, 'update_asset', { id: created.data.id, cost: 12000 }, accountantToken);
    assert.equal(updated.ok, true, updated.error?.message_ar);
    assert.equal(updated.data.cost, 12000);

    // Read-only cannot update or void the accountant's asset.
    assert.equal(raw(dbPath, 'update_asset', { id: created.data.id, cost: 1 }, readerToken).error.code, 'PERMISSION_DENIED');
    assert.equal(raw(dbPath, 'void_asset', { id: created.data.id, reason: 'محاولة' }, readerToken).error.code, 'PERMISSION_DENIED');
    assert.equal(raw(dbPath, 'list_assets', {}, readerToken).data.length, 1, 'denied writes changed nothing');
    assert.equal(raw(dbPath, 'list_assets', {}, readerToken).data[0].cost, 12000);

    // Owner can void.
    const voided = raw(dbPath, 'void_asset', { id: created.data.id, reason: 'إلغاء المالك' }, ownerToken);
    assert.equal(voided.ok, true, voided.error?.message_ar);
    assert.equal(raw(dbPath, 'list_assets', {}, ownerToken).data.length, 0);

    // Unauthenticated requests are rejected.
    const anonymous = raw(dbPath, 'list_assets', {}, '');
    assert.equal(anonymous.ok, false);
    assert.equal(anonymous.error.code, 'AUTH_REQUIRED');
  });

  it('command dispatch works through executeCommand (owner bootstrapped by test helper)', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('assets-dispatch.sqlite');
    const created = raw(dbPath, 'create_asset', {
      date: '2026-02-01', asset_name: 'عجانة', cost: 9000, acquisition_type: 'owner_contribution',
    }, '');
    // No token yet: setup required / auth required, never a silent success.
    assert.equal(created.ok, false);

    const { ownerToken } = setupUsers(dbPath);
    const ok = raw(dbPath, 'create_asset', {
      date: '2026-02-01', asset_name: 'عجانة', cost: 9000, acquisition_type: 'owner_contribution',
    }, ownerToken);
    assert.equal(ok.ok, true, ok.error?.message_ar);
    const listed = raw(dbPath, 'list_assets', {}, ownerToken);
    assert.equal(listed.data.length, 1);
    assert.equal(listed.data[0].asset_name, 'عجانة');
    const summary = raw(dbPath, 'assets_summary', {}, ownerToken);
    assert.equal(summary.data.contribution_total, 9000);
  });
});
