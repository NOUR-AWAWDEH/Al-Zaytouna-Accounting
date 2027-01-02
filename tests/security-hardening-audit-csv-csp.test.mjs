import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  executeCommandRaw, makeTempContext, makeSys, assertArabic, reportToCsv,
} from './helpers.mjs';
import { buildReportCsv, buildAnnualReportCsv } from '../src/utils/reportUtils.js';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(PROJECT_ROOT, 'src-core', 'cli.mjs');
const OWNER = {
  username: 'owner-hardening',
  display_name: 'مالك الاختبار',
  password: 'owner-hardening-strong-123',
};
const ACCOUNTANT = {
  username: 'accountant-hardening',
  display_name: 'محاسب الاختبار',
  password: 'accountant-hardening-strong-123',
  role: 'accountant',
};

function command(dbPath, name, payload = {}, accessToken = '') {
  return executeCommandRaw(dbPath, name, payload, { accessToken });
}

function setupOwner(dbPath) {
  const result = command(dbPath, 'auth_create_initial_owner', OWNER);
  assert.equal(result.ok, true, result.error?.message_ar);
  return result.data;
}

describe('Money/stock change audit trail (who made each change)', () => {
  it('records authenticated actor snapshots for successful money/stock changes and denies non-owner reads', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('money-audit.sqlite');
    const owner = setupOwner(dbPath);
    const createdAccountant = command(dbPath, 'create_user', ACCOUNTANT, owner.access_token);
    assert.equal(createdAccountant.ok, true, createdAccountant.error?.message_ar);
    const accountantId = createdAccountant.data.id;
    const login = command(dbPath, 'auth_login', {
      username: ACCOUNTANT.username,
      password: ACCOUNTANT.password,
    });
    assert.equal(login.ok, true, login.error?.message_ar);
    const accountantToken = login.data.access_token;

    const failed = command(dbPath, 'create_sale', {
      date: '2027-01-05', amount: 0, payment_method: 'cash',
    }, accountantToken);
    assert.equal(failed.ok, false);
    const noAuditYet = command(dbPath, 'list_money_audit', { limit: 50 }, owner.access_token);
    assert.equal(noAuditYet.ok, true, noAuditYet.error?.message_ar);
    assert.equal(noAuditYet.data.length, 0, 'failed commands do not create money audit rows');

    const sale = command(dbPath, 'create_sale', {
      date: '2027-01-05', amount: 12345, payment_method: 'cash', notes: 'بيع اختبار',
    }, accountantToken);
    assert.equal(sale.ok, true, sale.error?.message_ar);
    const expense = command(dbPath, 'create_expense', {
      date: '2027-01-06', category: 'electricity', amount: 500, payment_method: 'cash',
    }, accountantToken);
    assert.equal(expense.ok, true, expense.error?.message_ar);

    const listed = command(dbPath, 'list_money_audit', { limit: 50 }, owner.access_token);
    assert.equal(listed.ok, true, listed.error?.message_ar);
    assert.equal(listed.data.length, 2);
    const saleAudit = listed.data.find((row) => row.command === 'create_sale');
    const expenseAudit = listed.data.find((row) => row.command === 'create_expense');
    assert.ok(saleAudit, 'sale change is recorded');
    assert.ok(expenseAudit, 'expense change is recorded');
    assert.equal(saleAudit.actor_user_id, accountantId);
    assert.equal(saleAudit.actor_username, ACCOUNTANT.username);
    assert.equal(saleAudit.actor_display_name, ACCOUNTANT.display_name);
    assert.equal(saleAudit.actor_role, 'accountant');
    assert.equal(saleAudit.reference_type, 'sale');
    assert.equal(saleAudit.reference_id, sale.data.id);
    assert.equal(saleAudit.details.amount, 12345);
    assertArabic(saleAudit.summary_ar, 'money audit summary');
    assert.equal(expenseAudit.reference_type, 'expense');
    assert.equal(expenseAudit.reference_id, expense.data.id);

    // Non-owners cannot read or clear the trail; there is no clear command.
    const deniedAccountant = command(dbPath, 'list_money_audit', {}, accountantToken);
    assert.equal(deniedAccountant.ok, false);
    assert.equal(deniedAccountant.error.code, 'PERMISSION_DENIED');
    assertArabic(deniedAccountant.error.message_ar, 'permission denied message');

    // The trail is append-only at the database level.
    const sys = ctx.open('money-audit.sqlite');
    assert.throws(
      () => sys.rawDb.prepare("UPDATE money_audit_log SET summary_ar = 'tampered' WHERE id = ?").run(saleAudit.id),
      /MONEY_AUDIT_APPEND_ONLY/,
    );
    assert.throws(
      () => sys.rawDb.prepare('DELETE FROM money_audit_log WHERE id = ?').run(saleAudit.id),
      /MONEY_AUDIT_APPEND_ONLY/,
    );
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM money_audit_log').get().c), 2);
    sys.close();

    // Renaming the user later must not rewrite who made the earlier change.
    const renamed = command(dbPath, 'update_user', {
      id: accountantId,
      display_name: 'اسم محاسب جديد',
      role: 'accountant',
      is_active: true,
    }, owner.access_token);
    assert.equal(renamed.ok, true, renamed.error?.message_ar);
    const afterRename = command(dbPath, 'list_money_audit', { limit: 50 }, owner.access_token);
    const saleAfterRename = afterRename.data.find((row) => row.command === 'create_sale');
    assert.equal(saleAfterRename.actor_display_name, ACCOUNTANT.display_name);
  });

  it('rolls back the money/stock change when the audit row cannot be written', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('money-audit-rollback.sqlite');
    const owner = setupOwner(dbPath);
    const token = owner.access_token;

    const sabotage = ctx.open('money-audit-rollback.sqlite');
    sabotage.rawDb.exec(`CREATE TRIGGER trg_test_fail_audit
      BEFORE INSERT ON money_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'AUDIT_WRITE_FAILED_TEST');
      END`);
    sabotage.close();

    // Sale creation: the sale, its journal and its idempotency key must not persist.
    const salePayload = {
      date: '2027-01-05', amount: 5000, payment_method: 'cash',
      notes: 'بيع يجب أن يتراجع', idempotency_key: 'rollback-sale-key-0001',
    };
    const failedSale = command(dbPath, 'create_sale', salePayload, token);
    assert.equal(failedSale.ok, false);
    assert.equal(failedSale.error.code, 'MONEY_AUDIT_FAILED');
    assertArabic(failedSale.error.message_ar, 'money audit failure message');
    let check = ctx.open('money-audit-rollback.sqlite');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM sales').get().c), 0, 'sale rolled back');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), 0, 'sale journal rolled back');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM idempotency_keys').get().c), 0, 'idempotency key rolled back');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM money_audit_log').get().c), 0);
    check.close();

    // Purchase creation (stock): purchase, items, inventory and movements must not persist.
    const failedPurchase = command(dbPath, 'create_purchase', {
      date: '2027-01-05', supplier: 'مورد', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 5, unit_price: 1000 }],
      idempotency_key: 'rollback-purchase-key-0001',
    }, token);
    assert.equal(failedPurchase.ok, false);
    assert.equal(failedPurchase.error.code, 'MONEY_AUDIT_FAILED');
    check = ctx.open('money-audit-rollback.sqlite');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM purchases').get().c), 0, 'purchase rolled back');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM purchase_items').get().c), 0);
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_items').get().c), 0);
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM inventory_movements').get().c), 0);
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM money_audit_log').get().c), 0);
    check.close();

    // Remove the sabotage trigger; the same idempotency keys now succeed cleanly.
    const unlock = ctx.open('money-audit-rollback.sqlite');
    unlock.rawDb.exec('DROP TRIGGER trg_test_fail_audit');
    unlock.close();

    const created = command(dbPath, 'create_sale', salePayload, token);
    assert.equal(created.ok, true, created.error?.message_ar);
    let auditRows = command(dbPath, 'list_money_audit', { limit: 50 }, token);
    assert.equal(auditRows.data.length, 1);

    // Update and void also roll back when the audit write fails.
    const relock = ctx.open('money-audit-rollback.sqlite');
    relock.rawDb.exec(`CREATE TRIGGER trg_test_fail_audit_update
      BEFORE INSERT ON money_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'AUDIT_WRITE_FAILED_UPDATE');
      END`);
    relock.close();

    const failedUpdate = command(dbPath, 'update_sale', { id: created.data.id, amount: 9000 }, token);
    assert.equal(failedUpdate.ok, false);
    assert.equal(failedUpdate.error.code, 'MONEY_AUDIT_FAILED');
    const failedVoid = command(dbPath, 'void_sale', { id: created.data.id, reason: 'اختبار' }, token);
    assert.equal(failedVoid.ok, false);
    assert.equal(failedVoid.error.code, 'MONEY_AUDIT_FAILED');
    check = ctx.open('money-audit-rollback.sqlite');
    const saleRow = check.rawDb.prepare('SELECT amount, is_voided FROM sales WHERE id = ?').get(created.data.id);
    assert.equal(Number(saleRow.amount), 5000, 'sale update rolled back');
    assert.equal(Number(saleRow.is_voided), 0, 'sale void rolled back');
    assert.equal(Number(check.rawDb.prepare('SELECT COUNT(*) AS c FROM money_audit_log').get().c), 1);
    const activeJournal = check.rawDb.prepare(
      "SELECT COUNT(*) AS c FROM journal_entries WHERE reference_type = 'sale' AND reference_id = ? AND is_voided = 0",
    ).get(created.data.id);
    assert.equal(Number(activeJournal.c), 1, 'sale journal still active after rolled-back update/void');
    check.close();
  });

  it('logs every create, edit, void, and close mutation with the acting user and no duplicates on retry', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('money-audit-all.sqlite');
    const owner = setupOwner(dbPath);
    const createdAccountant = command(dbPath, 'create_user', ACCOUNTANT, owner.access_token);
    assert.equal(createdAccountant.ok, true, createdAccountant.error?.message_ar);
    const accountantId = createdAccountant.data.id;
    const login = command(dbPath, 'auth_login', {
      username: ACCOUNTANT.username, password: ACCOUNTANT.password,
    });
    assert.equal(login.ok, true, login.error?.message_ar);
    const accountantToken = login.data.access_token;
    const ownerToken = owner.access_token;
    const accountantActor = {
      id: accountantId, username: ACCOUNTANT.username,
      display_name: ACCOUNTANT.display_name, role: 'accountant',
    };
    const ownerActor = {
      id: owner.user.id, username: OWNER.username,
      display_name: OWNER.display_name, role: 'owner',
    };

    function listAudit() {
      const listed = command(dbPath, 'list_money_audit', { limit: 1000 }, ownerToken);
      assert.equal(listed.ok, true, listed.error?.message_ar);
      return listed.data;
    }

    function act(commandName, payload, token, actor, { idempotent = false, refType = null } = {}) {
      const before = listAudit().length;
      const result = command(dbPath, commandName, payload, token);
      assert.equal(result.ok, true, `${commandName} failed: ${result.error?.code} ${result.error?.message_ar}`);
      const after = listAudit();
      assert.equal(after.length, before + 1, `${commandName} appends exactly one audit row`);
      const row = after[0];
      assert.equal(row.command, commandName);
      assert.equal(row.actor_user_id, actor.id, `${commandName} actor id`);
      assert.equal(row.actor_username, actor.username);
      assert.equal(row.actor_display_name, actor.display_name);
      assert.equal(row.actor_role, actor.role);
      assertArabic(row.summary_ar, `${commandName} summary`);
      if (refType) assert.equal(row.reference_type, refType, `${commandName} reference type`);
      if (idempotent) {
        const retry = command(dbPath, commandName, payload, token);
        assert.equal(retry.ok, true, `${commandName} retry failed: ${retry.error?.code}`);
        if (result.data?.id !== undefined) assert.equal(retry.data.id, result.data.id, `${commandName} retry returns same record`);
        const afterRetry = listAudit();
        assert.equal(afterRetry.length, before + 1, `${commandName} idempotent retry must not add a second audit row`);
      }
      return result.data;
    }

    // Sales: create / update / void (plus one active cash sale so cash stays positive)
    act('create_sale', {
      date: '2027-01-01', amount: 5000, payment_method: 'cash', notes: 'بيع قائم',
      idempotency_key: 'audit-sale-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'sale' });
    const sale = act('create_sale', {
      date: '2027-01-01', amount: 3000, payment_method: 'cash', notes: 'بيع للتعديل',
    }, accountantToken, accountantActor, { refType: 'sale' });
    act('update_sale', { id: sale.id, amount: 4000 }, accountantToken, accountantActor, { refType: 'sale' });
    act('void_sale', { id: sale.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'sale' });

    // Purchases: create / update / void (and stock for COGS/wastage)
    const purchase = act('create_purchase', {
      date: '2027-01-02', supplier: 'مورد', payment_method: 'credit',
      items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
      idempotency_key: 'audit-purchase-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'purchase' });
    act('update_purchase', { id: purchase.id, supplier: 'مورد محدث' }, accountantToken, accountantActor, { refType: 'purchase' });
    const purchaseToVoid = act('create_purchase', {
      date: '2027-01-02', supplier: 'مورد آخر', payment_method: 'credit',
      items: [{ item_name: 'سكر', quantity: 1, unit_price: 500 }],
    }, accountantToken, accountantActor, { refType: 'purchase' });
    act('void_purchase', { id: purchaseToVoid.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'purchase' });

    const inventory = command(dbPath, 'list_inventory', {}, accountantToken);
    assert.equal(inventory.ok, true, inventory.error?.message_ar);
    const flour = inventory.data.find((item) => item.name === 'طحين');
    assert.ok(flour, 'inventory item exists');

    // COGS: create / void
    const cogs = act('create_cogs_entry', {
      date: '2027-01-03', items: [{ inventory_item_id: flour.id, quantity: 2 }],
      idempotency_key: 'audit-cogs-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'cogs_consumption' });
    act('void_cogs_entry', { id: cogs.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'cogs_consumption' });

    // Wastage: create / void
    const wastage = act('create_wastage_entry', {
      date: '2027-01-03', category: 'dough_loss', items: [{ inventory_item_id: flour.id, quantity: 2 }],
      idempotency_key: 'audit-wastage-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'wastage' });
    act('void_wastage_entry', { id: wastage.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'wastage' });

    // Expenses: create / update / void
    const expense = act('create_expense', {
      date: '2027-01-04', category: 'electricity', amount: 500, payment_method: 'cash',
      description: 'كهرباء', idempotency_key: 'audit-expense-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'expense' });
    act('update_expense', { id: expense.id, amount: 700 }, accountantToken, accountantActor, { refType: 'expense' });
    act('void_expense', { id: expense.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'expense' });

    // Funding: create / update / void
    const funding = act('create_funding', {
      date: '2027-01-04', source_name: 'المالك', amount: 20000, funding_type: 'owner_capital',
      notes: 'تمويل', idempotency_key: 'audit-funding-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'funding' });
    act('update_funding', { id: funding.id, amount: 25000 }, accountantToken, accountantActor, { refType: 'funding' });
    act('void_funding', { id: funding.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'funding' });

    // Assets: create / update (accountant), void (owner)
    const asset = act('create_asset', {
      date: '2027-01-05', asset_name: 'عجانة', cost: 9000, acquisition_type: 'owner_contribution',
      idempotency_key: 'audit-asset-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'asset' });
    act('update_asset', { id: asset.id, cost: 10000 }, accountantToken, accountantActor, { refType: 'asset' });
    act('void_asset', { id: asset.id, reason: 'اختبار' }, ownerToken, ownerActor, { refType: 'asset' });

    // Withdrawals: create / update / void, and a second withdrawal with settlement
    const withdrawal = act('create_withdrawal', {
      date: '2027-01-06', withdrawal_type: 'owner_personal', amount: 2000, recoverable: 0,
      beneficiary: 'المالك', description: 'سحب', idempotency_key: 'audit-withdrawal-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'withdrawal' });
    act('update_withdrawal', { id: withdrawal.id, amount: 2500 }, accountantToken, accountantActor, { refType: 'withdrawal' });
    act('void_withdrawal', { id: withdrawal.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'withdrawal' });
    const advance = act('create_withdrawal', {
      date: '2027-01-06', withdrawal_type: 'owner_personal', amount: 1000, recoverable: 1,
      beneficiary: 'المالك', description: 'سلفة',
    }, accountantToken, accountantActor, { refType: 'withdrawal' });
    act('settle_withdrawal', {
      id: advance.id, date: '2027-01-07', amount: 1000, notes: 'استرداد',
      idempotency_key: 'audit-settle-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'withdrawal_settlement' });

    // Liabilities and liability payments: create / update / payment / void payment / void liability
    const liability = act('create_liability', {
      date: '2027-01-08', creditor_name: 'دائن اختبار', debt_type: 'other', original_amount: 10000,
      idempotency_key: 'audit-liability-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'liability' });
    act('update_liability', { id: liability.id, original_amount: 12000 }, accountantToken, accountantActor, { refType: 'liability' });
    const payment = act('record_liability_payment', {
      liability_id: liability.id, date: '2027-01-09', amount: 1000, payment_method: 'cash',
      idempotency_key: 'audit-payment-key-0001',
    }, accountantToken, accountantActor, { idempotent: true, refType: 'liability_payment' });
    act('void_liability_payment', { id: payment.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'liability_payment' });
    act('void_liability', { id: liability.id, reason: 'اختبار' }, accountantToken, accountantActor, { refType: 'liability' });

    // Cash close
    const preview = command(dbPath, 'get_cash_preview', { date: '2027-01-15' }, accountantToken);
    assert.equal(preview.ok, true, preview.error?.message_ar);
    act('close_cash_session', {
      date: '2027-01-15', actual_balance: preview.data.expected_closing_balance,
      idempotency_key: 'audit-cash-close-key-0001',
    }, ownerToken, ownerActor, { idempotent: true, refType: 'cash_session' });

    // Fiscal year close (owner only)
    act('close_fiscal_year', { year: 2026, notes: 'إقفال اختبار' }, ownerToken, ownerActor, { refType: 'fiscal_year' });

    const rows = listAudit();
    const expectedCommands = [
      'create_sale', 'update_sale', 'void_sale',
      'create_purchase', 'update_purchase', 'void_purchase',
      'create_cogs_entry', 'void_cogs_entry',
      'create_wastage_entry', 'void_wastage_entry',
      'create_expense', 'update_expense', 'void_expense',
      'create_funding', 'update_funding', 'void_funding',
      'create_asset', 'update_asset', 'void_asset',
      'create_withdrawal', 'update_withdrawal', 'void_withdrawal', 'settle_withdrawal',
      'create_liability', 'update_liability', 'record_liability_payment',
      'void_liability_payment', 'void_liability',
      'close_cash_session', 'close_fiscal_year',
    ];
    const loggedCommands = new Set(rows.map((row) => row.command));
    for (const commandName of expectedCommands) {
      assert.ok(loggedCommands.has(commandName), `${commandName} is logged`);
    }
    // 30 distinct actions plus the extra create_sale, create_purchase and create_withdrawal.
    assert.equal(rows.length, expectedCommands.length + 3);
    assert.equal(rows.filter((row) => row.command === 'create_sale').length, 2, 'two distinct sales logged; idempotent retry logged once');
    assert.equal(rows.filter((row) => row.command === 'create_purchase').length, 2, 'two distinct purchases logged');
    assert.equal(rows.filter((row) => row.command === 'close_fiscal_year').length, 1);
    const fiscalRow = rows.find((row) => row.command === 'close_fiscal_year');
    assert.equal(fiscalRow.actor_role, 'owner');
    assert.equal(fiscalRow.reference_id, 2026);
    const ownerCommands = new Set(['close_cash_session', 'close_fiscal_year', 'void_asset']);
    for (const commandName of ownerCommands) {
      const ownerRow = rows.find((row) => row.command === commandName);
      assert.equal(ownerRow.actor_user_id, owner.user.id, `${commandName} logged to owner`);
      assert.equal(ownerRow.actor_role, 'owner');
    }
    for (const row of rows) {
      if (ownerCommands.has(row.command)) continue;
      assert.equal(row.actor_user_id, accountantId, `${row.command} logged to accountant`);
      assert.equal(row.actor_role, 'accountant');
    }
  });
});

describe('CSV formula injection guard', () => {
  it('prefixes dangerous string cells with an apostrophe and leaves numeric negatives intact', () => {
    const report = {
      title_ar: 'تقرير اختبار',
      period: { from: '2027-01-01', to: '2027-01-31' },
      columns: [
        { key: 'text', label: 'نص' },
        { key: 'amount', label: 'المبلغ' },
      ],
      rows: [
        { text: '=SUM(A1:A2)', amount: 100 },
        { text: '+1+1', amount: -250 },
        { text: '-cmd|calc', amount: -1250 },
        { text: '@SUM(1,1)', amount: 0 },
        { text: '\t=1+1', amount: 25 },
        { text: '\r=1+1', amount: 50 },
        { text: 'نص عادي', amount: 75 },
      ],
      notes_ar: 'ملاحظة',
    };
    const csv = reportToCsv(report);
    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes('"\'=SUM(A1:A2)"'));
    assert.ok(csv.includes('"\'+1+1"'));
    assert.ok(csv.includes('"\'-cmd|calc"'));
    assert.ok(csv.includes('"\'@SUM(1,1)"'));
    assert.ok(csv.includes('"\'\t=1+1"'));
    assert.ok(csv.includes('"\'\r=1+1"'));
    assert.ok(csv.includes('"نص عادي"'));
    // Numeric negatives are values, not formulas: the leading minus is preserved.
    assert.ok(csv.includes('"-250"'));
    assert.ok(csv.includes('"-1250"'));
    assert.ok(!csv.includes('"\'-250"'));
  });

  it('protects the frontend report and annual-package CSV exports against formula injection', () => {
    const report = {
      key: 'sales_breakdown',
      title_ar: 'تقرير اختبار',
      columns: [
        { key: 'party', label: 'الجهة' },
        { key: 'notes', label: 'ملاحظات' },
        { key: 'amount', label: 'المبلغ' },
      ],
      rows: [
        { party: '=SUM(A1:A2)', notes: '+1+1', amount: 100 },
        { party: '-cmd|calc', notes: '@SUM(1,1)', amount: -250 },
        { party: '\t=1+1', notes: '\r=1+1', amount: 50 },
        { party: 'طبيعي', notes: 'نص', amount: 75 },
      ],
      totals: {},
      notes_ar: 'ملاحظة',
    };
    const reportCsv = buildReportCsv(report, '=business', '@range');
    assert.ok(reportCsv.includes('"\'=SUM(A1:A2)"'));
    assert.ok(reportCsv.includes('"\'+1+1"'));
    assert.ok(reportCsv.includes('"\'-cmd|calc"'));
    assert.ok(reportCsv.includes('"\'@SUM(1,1)"'));
    assert.ok(reportCsv.includes('"\'\t=1+1"'));
    assert.ok(reportCsv.includes('"\'\r=1+1"'));
    assert.ok(reportCsv.includes('"\'=business"'));
    assert.ok(reportCsv.includes('"\'@range"'));
    assert.ok(reportCsv.includes('"-2.5"'), 'negative money stays numeric');
    assert.ok(!reportCsv.includes('"\'-2.5"'));
    assert.ok(reportCsv.includes('"طبيعي"'));

    const annual = {
      key: 'income_statement',
      fiscal_year: 2026,
      title_ar: '=TITLE()',
      status_ar: 'مقفلة',
      period_status_ar: 'كامل',
      warnings: ['=WARN(1)', 'تحذير عادي'],
      kpis: [{ label: '+KPI', kind: 'text', value: '@VALUE' }],
      sections: [{
        title_ar: '-SECTION',
        columns: [
          { key: 'party', label: '=HEADER', kind: 'text' },
          { key: 'amount', label: 'المبلغ', kind: 'money' },
        ],
        rows: [{ party: '=SUM(1,1)', amount: -25000 }],
        totals: { amount: -25000 },
        notes_ar: 'ملاحظة',
      }],
      notes_ar: 'ملاحظة عامة',
    };
    const annualCsv = buildAnnualReportCsv(annual, '=BIZ', '@RANGE');
    assert.ok(annualCsv.startsWith('\uFEFF'));
    assert.ok(annualCsv.includes('"\'=TITLE()"'));
    assert.ok(annualCsv.includes('"\'=BIZ"'));
    assert.ok(annualCsv.includes('"\'@RANGE"'));
    assert.ok(annualCsv.includes('"\'=WARN(1)"'));
    assert.ok(annualCsv.includes('"\'-SECTION"'));
    assert.ok(annualCsv.includes('"\'=HEADER"'));
    assert.ok(annualCsv.includes('"\'=SUM(1,1)"'));
    assert.ok(annualCsv.includes('"\'+KPI"'));
    assert.ok(annualCsv.includes('"\'@VALUE"'));
    assert.ok(annualCsv.includes('"-250"'), 'negative annual money stays numeric');
    assert.ok(!annualCsv.includes('"\'-250"'));
  });
});

describe('Content Security Policy and error / input hardening', () => {
  it('sets a restrictive production CSP and a dev CSP in tauri.conf.json', () => {
    const conf = JSON.parse(readFileSync(join(PROJECT_ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
    const csp = conf.app?.security?.csp;
    assert.equal(typeof csp, 'string');
    assert.ok(csp.length > 0);
    const directives = Object.fromEntries(csp.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values.join(' ')];
    }));
    assert.equal(directives['default-src'], "'self'");
    assert.equal(directives['script-src'], "'self'");
    assert.ok(!directives['script-src'].includes('unsafe-inline'));
    assert.ok(!directives['script-src'].includes('unsafe-eval'));
    assert.equal(directives['object-src'], "'none'");
    assert.equal(directives['base-uri'], "'self'");
    assert.equal(directives['frame-ancestors'], "'none'");
    assert.ok(directives['connect-src'].includes('ipc:'));
    assert.equal(typeof conf.app?.security?.devCsp, 'string');
  });

  it('returns Arabic AppError messages instead of raw errors and enforces input limits', (t) => {
    const sys = makeSys(t);
    assert.throws(() => sys.resolveDateRange({ preset: 'not-a-preset' }), (err) => {
      assert.equal(err.code, 'INVALID_DATE_PRESET');
      assertArabic(err.messageAr);
      return true;
    });
    assert.throws(() => sys.getReport('not_a_report', { preset: 'custom', from: '2027-01-01', to: '2027-01-31' }), (err) => {
      assert.equal(err.code, 'UNKNOWN_REPORT');
      assertArabic(err.messageAr);
      return true;
    });
    // Text limit
    const tooLong = { date: '2027-01-05', amount: 1000, payment_method: 'cash', notes: 'ن'.repeat(501) };
    assert.throws(() => sys.createSale(tooLong), (err) => {
      assert.equal(err.code, 'TEXT_TOO_LONG');
      assertArabic(err.messageAr);
      return true;
    });
    // List limit
    const tooManyItems = Array.from({ length: 201 }, (_, i) => ({
      item_name: `صنف ${i}`, quantity: 1, unit_price: 100,
    }));
    assert.throws(() => sys.createPurchase({
      date: '2027-01-05', supplier: 'مورد', payment_method: 'cash', items: tooManyItems,
    }), (err) => {
      assert.equal(err.code, 'TOO_MANY_ITEMS');
      assertArabic(err.messageAr);
      return true;
    });
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM sales').get().c), 0);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM purchases').get().c), 0);

    const ctx = makeTempContext(t);
    const dbPath = ctx.path('hardening-dispatch.sqlite');
    const owner = setupOwner(dbPath);
    const unknownReport = command(dbPath, 'get_report', { key: 'not_a_report' }, owner.access_token);
    assert.equal(unknownReport.ok, false);
    assert.equal(unknownReport.error.code, 'UNKNOWN_REPORT');
    assertArabic(unknownReport.error.message_ar, 'unknown report message');
    assert.ok(!/not_a_report/.test(unknownReport.error.message_ar), 'user input is not echoed');

    const longNote = command(dbPath, 'create_sale', tooLong, owner.access_token);
    assert.equal(longNote.ok, false);
    assert.equal(longNote.error.code, 'TEXT_TOO_LONG');
    assertArabic(longNote.error.message_ar, 'text limit message');

    const huge = command(dbPath, 'create_sale', {
      date: '2027-01-05', amount: 1000, payment_method: 'cash', notes: 'x'.repeat(200001),
    }, owner.access_token);
    assert.equal(huge.ok, false);
    assert.equal(huge.error.code, 'PAYLOAD_TOO_LARGE');
    assertArabic(huge.error.message_ar, 'payload limit message');

    const tooMany = command(dbPath, 'create_purchase', {
      date: '2027-01-05', supplier: 'مورد', payment_method: 'cash', items: tooManyItems,
    }, owner.access_token);
    assert.equal(tooMany.ok, false);
    assert.equal(tooMany.error.code, 'TOO_MANY_ITEMS');
    assertArabic(tooMany.error.message_ar, 'list limit message');

    const unknownCommand = command(dbPath, 'no_such_command', {}, owner.access_token);
    assert.equal(unknownCommand.ok, false);
    assert.equal(unknownCommand.error.code, 'UNKNOWN_COMMAND');
    assertArabic(unknownCommand.error.message_ar, 'unknown command message');

    // CLI malformed JSON must not leak parser internals.
    const cli = spawnSync(process.execPath, [CLI, '--db', dbPath], {
      input: '{not valid json',
      encoding: 'utf8',
      windowsHide: true,
    });
    const parsed = JSON.parse(cli.stdout.trim());
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error.code, 'BAD_REQUEST');
    assertArabic(parsed.error.message_ar, 'bad request message');
    assert.ok(!/Unexpected token|position|JSON/i.test(parsed.error.message_ar));
  });
});
