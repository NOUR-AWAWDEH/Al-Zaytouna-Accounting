import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, copyFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  MAIN_ACCOUNT_CODES, makeSys, makeTempContext, executeCommand, assertArabic, throwsCode, captureError, assertIntegrity, snapshotDb,
} from './helpers.mjs';

describe('12. Backup and Restore', () => {
  it('createBackup and validateBackup succeed; restoreBackup restores exact state after later changes', (t) => {
    const ctx = makeTempContext(t);
    const sys = ctx.open('live.sqlite');

    const sale1 = sys.createSale({ date: '2027-01-05', amount: 10000, payment_method: 'cash', notes: 'قبل النسخ' });
    sys.createPurchase({ date: '2027-01-06', supplier: 'مورد ب', payment_method: 'credit', items: [{ item_name: 'دقيق', quantity: 10, unit_price: 500 }] });
    sys.createFunding({ date: '2027-01-07', source_name: 'الأخ', amount: 3000, funding_type: 'family_loan' });

    const backupPath = ctx.path('backups/backup-1.sqlite');
    const created = sys.createBackup(backupPath);
    assert.equal(created.path, backupPath);
    assert.ok(created.size_bytes > 0);
    assert.equal(created.validation.valid, true);

    const validation = sys.validateBackup(backupPath);
    assert.equal(validation.valid, true);
    assert.equal(validation.integrity_check, 'ok');
    assert.equal(validation.journal_check.valid, true);
    assert.ok(validation.accounts_count >= 20);

    const before = snapshotDb(sys);
    const cashBefore = sys.getCashBalance();

    // Mutate live database substantially after the backup.
    sys.createSale({ date: '2027-01-10', amount: 77700, payment_method: 'cash', notes: 'بعد النسخ' });
    sys.voidSale(sale1.id, 'إلغاء بعد النسخة');
    const creditLiab = sys.listLiabilities().find((l) => l.source_type === 'purchase');
    sys.recordLiabilityPayment({ liability_id: creditLiab.id, date: '2027-01-11', amount: 2000 });
    assert.notDeepEqual(snapshotDb(sys), before, 'live data changed after backup');

    const restored = sys.restoreBackup(backupPath);
    assert.equal(restored.validation.valid, true);
    assert.deepEqual(snapshotDb(sys), before, 'restored tables equal exact backup snapshot');
    assert.equal(sys.getCashBalance(), cashBefore);
    assertIntegrity(sys);

    // Reopened connection remains writable.
    const postRestoreSale = sys.createSale({ date: '2027-01-12', amount: 1500, payment_method: 'cash' });
    assert.ok(postRestoreSale.id > 0);
    assert.equal(sys.getCashBalance(), cashBefore + 1500);
    assertIntegrity(sys);
  });

  it('rejects backing up over the live database or over an existing backup file', (t) => {
    const ctx = makeTempContext(t);
    const sys = ctx.open('live.sqlite');
    sys.createSale({ date: '2027-01-05', amount: 1000, payment_method: 'cash' });

    throwsCode(() => sys.createBackup(sys.dbPath), 'BACKUP_SAME_FILE');
    const target = ctx.path('existing.sqlite');
    sys.createBackup(target);
    throwsCode(() => sys.createBackup(target), 'BACKUP_EXISTS');
    assert.equal(sys.validateBackup(target).valid, true);
    assertIntegrity(sys);
  });

  it('rejects missing, corrupted, non-schema, and journal-unbalanced backups without touching live data', (t) => {
    const ctx = makeTempContext(t);
    const sys = ctx.open('live.sqlite');
    sys.createSale({ date: '2027-01-05', amount: 15000, payment_method: 'cash' });
    const before = snapshotDb(sys);

    const missing = ctx.path('missing.sqlite');
    throwsCode(() => sys.validateBackup(missing), 'INVALID_BACKUP');
    throwsCode(() => sys.restoreBackup(missing), 'INVALID_BACKUP');

    const garbage = ctx.path('garbage.sqlite');
    writeFileSync(garbage, Buffer.from('NOT A SQLITE DATABASE — corrupted bytes \u0000\u0001\u0002 garbage garbage garbage'));
    throwsCode(() => sys.validateBackup(garbage), 'INVALID_BACKUP');
    throwsCode(() => sys.restoreBackup(garbage), 'INVALID_BACKUP');

    const wrongSchema = ctx.path('wrong-schema.sqlite');
    const otherDb = new DatabaseSync(wrongSchema);
    otherDb.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY); INSERT INTO unrelated VALUES (1);');
    otherDb.close();
    throwsCode(() => sys.validateBackup(wrongSchema), 'INVALID_BACKUP');
    throwsCode(() => sys.restoreBackup(wrongSchema), 'INVALID_BACKUP');

    // Valid SQLite file with valid header totals but tampered journal lines must fail journal balance audit.
    const goodBackup = ctx.path('good.sqlite');
    sys.createBackup(goodBackup);
    const tampered = ctx.path('tampered.sqlite');
    copyFileSync(goodBackup, tampered);
    const tamperDb = new DatabaseSync(tampered);
    tamperDb.exec('UPDATE journal_entry_lines SET debit = debit + 100 WHERE id = (SELECT id FROM journal_entry_lines WHERE debit > 0 LIMIT 1)');
    tamperDb.close();
    throwsCode(() => sys.validateBackup(tampered), 'INVALID_BACKUP');
    throwsCode(() => sys.restoreBackup(tampered), 'INVALID_BACKUP');

    assert.deepEqual(snapshotDb(sys), before, 'failed restores leave live database untouched');
    assertIntegrity(sys);
  });
});

describe('13. Settings and account protection', () => {
  it('addSubaccount works with valid parent/type; main accounts and core settings are protected', (t) => {
    const sys = makeSys(t);
    const originalNames = new Map(sys.rawDb.prepare('SELECT code, name_ar FROM accounts').all().map((r) => [r.code, r.name_ar]));

    const sub = sys.addSubaccount({ code: '5011', name_ar: 'تكلفة مواد خام إضافية', type: 'expense', parent_code: '501' });
    assert.equal(sub.code, '5011');
    assert.equal(sub.parent_code, '501');
    assert.equal(sub.type, 'expense');
    assert.equal(sub.is_system, 0);
    assert.equal(sub.is_active, 1);
    assert.ok(sys.getAccounts().some((a) => a.code === '5011'));

    throwsCode(() => sys.addSubaccount({ code: '5012', name_ar: 'فرعي', type: 'expense', parent_code: '999' }), 'INVALID_PARENT');
    throwsCode(() => sys.addSubaccount({ code: '5013', name_ar: 'فرعي', type: 'asset', parent_code: '501' }), 'PARENT_TYPE_MISMATCH');
    throwsCode(() => sys.addSubaccount({ code: '12', name_ar: 'فرعي', type: 'expense', parent_code: '501' }), 'INVALID_ACCOUNT_CODE');
    throwsCode(() => sys.addSubaccount({ code: '5014', name_ar: 'فرعي', type: 'other', parent_code: '501' }), 'INVALID_ACCOUNT_TYPE');
    throwsCode(() => sys.addSubaccount({ code: '5015', name_ar: '   ', type: 'expense', parent_code: '501' }), 'INVALID_ACCOUNT_NAME');

    // Cannot overwrite an existing main system account via addSubaccount.
    captureError(() => sys.addSubaccount({ code: '101', name_ar: 'اسم مزور', type: 'asset', parent_code: '101' }));
    captureError(() => sys.addSubaccount({ code: '401', name_ar: 'اسم مزور', type: 'revenue', parent_code: '401' }));

    for (const code of MAIN_ACCOUNT_CODES) {
      const row = sys.rawDb.prepare('SELECT name_ar, is_system FROM accounts WHERE code = ?').get(code);
      assert.ok(row, `main account ${code} still present`);
      assert.equal(row.name_ar, originalNames.get(code), `main account ${code} name unchanged`);
      assert.equal(row.is_system, 1);
    }

    const updated = sys.updateSettings({ business_name: '  مخبز   الزيتونة  ', currency: 'USD', language: 'en', rtl: '0' });
    assert.equal(updated.business_name, 'مخبز الزيتونة');
    assert.equal(updated.currency, 'ILS');
    assert.equal(updated.language, 'ar');
    assert.equal(updated.rtl, '1');
    assertIntegrity(sys);
  });

  it('accounting_start_date defaults to 2026-01-01, is manually changeable, enforced for new entries, and never after the first entry', (t) => {
    const sys = makeSys(t);
    assert.equal(sys.getSettings().accounting_start_date, '2026-01-01');
    sys.updateSettings({ accounting_start_date: '2027-02-01' });
    assert.equal(sys.getSettings().accounting_start_date, '2027-02-01');
    throwsCode(() => sys.createSale({ date: '2027-01-31', amount: 1000, payment_method: 'cash' }), 'BEFORE_START_DATE');
    sys.createSale({ date: '2027-02-01', amount: 5000, payment_method: 'cash' });

    // Manual change after transactions is allowed to an earlier (or equal)
    // date, but never later than the first recorded entry.
    throwsCode(() => sys.updateSettings({ accounting_start_date: '2027-03-01' }), 'START_DATE_AFTER_FIRST_ENTRY');
    throwsCode(() => sys.updateSettings({ accounting_start_date: '2027-02-02' }), 'START_DATE_AFTER_FIRST_ENTRY');
    assert.equal(sys.getSettings().accounting_start_date, '2027-02-01');
    sys.updateSettings({ accounting_start_date: '2026-01-01' });
    assert.equal(sys.getSettings().accounting_start_date, '2026-01-01');
    sys.updateSettings({ accounting_start_date: '2027-02-01' });
    assert.equal(sys.getSettings().accounting_start_date, '2027-02-01', 'date equal to the first entry is allowed');

    // Voided journal history still guards the start date.
    const sys2 = makeSys(t);
    const s = sys2.createSale({ date: '2027-01-05', amount: 2000, payment_method: 'cash' });
    sys2.voidSale(s.id);
    throwsCode(() => sys2.updateSettings({ accounting_start_date: '2027-01-10' }), 'START_DATE_AFTER_FIRST_ENTRY');
    assert.equal(sys2.getSettings().accounting_start_date, '2026-01-01');
    sys2.updateSettings({ accounting_start_date: '2026-06-01' });
    assert.equal(sys2.getSettings().accounting_start_date, '2026-06-01', 'earlier manual change allowed even after voided history');
    assertIntegrity(sys);
    assertIntegrity(sys2);
  });
});

describe('14. executeCommand dispatcher', () => {
  it('valid commands return {ok:true, data} and persist changes to the target database', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('dispatch.sqlite');

    const health = executeCommand(dbPath, 'health', {});
    assert.equal(health.ok, true);
    assert.equal(health.data.journal_check.valid, true);

    const created = executeCommand(dbPath, 'create_sale', { date: '2027-01-05', amount: 4200, payment_method: 'cash', notes: 'عبر الأمر' });
    assert.equal(created.ok, true);
    assert.ok(Number.isInteger(created.data.id) && created.data.id > 0);

    const second = executeCommand(dbPath, 'create_sale', { date: '2027-01-05', amount: 1800, payment_method: 'credit' });
    assert.equal(second.ok, true);

    const listed = executeCommand(dbPath, 'list_sales', {});
    assert.equal(listed.ok, true);
    assert.equal(listed.data.length, 2, 'separate dispatcher invocations share persistent database');

    const dash = executeCommand(dbPath, 'get_dashboard', { date: '2027-01-05' });
    assert.equal(dash.ok, true);
    assert.equal(dash.data.today_sales, 6000);

    const report = executeCommand(dbPath, 'get_report', { key: 'daily_sales', options: { preset: 'custom', from: '2027-01-01', to: '2027-12-31' } });
    assert.equal(report.ok, true);
    assert.equal(report.data.totals.amount, 6000);

    const settings = executeCommand(dbPath, 'get_settings', null);
    assert.equal(settings.ok, true);
    assert.equal(settings.data.currency, 'ILS');
  });

  it('unknown commands and domain errors return {ok:false, error:{code, message_ar}} with Arabic messages', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('dispatch-errors.sqlite');

    const unknown = executeCommand(dbPath, 'unknown_command_xyz', {});
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error.code, 'UNKNOWN_COMMAND');
    assertArabic(unknown.error.message_ar);

    const invalidAmount = executeCommand(dbPath, 'create_sale', { date: '2027-01-05', amount: 0 });
    assert.equal(invalidAmount.ok, false);
    assert.equal(invalidAmount.error.code, 'INVALID_AMOUNT');
    assertArabic(invalidAmount.error.message_ar);

    const earlyDate = executeCommand(dbPath, 'create_sale', { date: '2025-05-01', amount: 1000 });
    assert.equal(earlyDate.ok, false);
    assert.equal(earlyDate.error.code, 'BEFORE_START_DATE');
    assertArabic(earlyDate.error.message_ar);

    const notFound = executeCommand(dbPath, 'void_sale', { id: 99999 });
    assert.equal(notFound.ok, false);
    assert.equal(notFound.error.code, 'NOT_FOUND');
    assertArabic(notFound.error.message_ar);

    const listed = executeCommand(dbPath, 'list_sales', {});
    assert.equal(listed.ok, true);
    assert.equal(listed.data.length, 0, 'failed commands do not write partial transactions');
  });
});
