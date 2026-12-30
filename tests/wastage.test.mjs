import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  makeSys, makeTempContext, assertArabic, throwsCode, assertSingleJournal,
  activeJournalEntries, assertIntegrity, executeCommand, reportToCsv,
} from './helpers.mjs';

const DA = '2027-01-05';

function seedFlour(sys) {
  sys.createPurchase({
    date: '2027-01-03', supplier: 'مورد', payment_method: 'cash',
    items: [{ item_name: 'طحين', quantity: 10, unit_price: 1000 }],
  });
  return sys.listInventory()[0];
}

describe('Wastage (الهالك والفاقد) — lost dough & bad-quality bread', () => {
  it('account 514 exists as a system expense and wastage tables start empty', (t) => {
    const sys = makeSys(t);
    const a = sys.rawDb.prepare("SELECT * FROM accounts WHERE code = '514'").get();
    assert.ok(a, 'account 514 exists');
    assert.equal(a.type, 'expense');
    assertArabic(a.name_ar, 'wastage account Arabic name');
    assert.match(a.name_ar, /الهالك/);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) c FROM wastage_entries').get().c), 0);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) c FROM wastage_entry_lines').get().c), 0);
    assertIntegrity(sys);
  });

  it('dough wastage from inventory posts Dr 514 / Cr 104, reduces stock & ledger together, cash unchanged', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    sys.createSale({ date: '2027-01-04', amount: 20000, payment_method: 'cash' });
    const cashBefore = sys.getCashBalance();

    const entry = sys.createWastageEntry({
      date: DA, category: 'dough_loss', notes: 'عجين فسد أثناء التخمير',
      items: [{ inventory_item_id: flour.id, quantity: 3, unit_name: 'كغ' }],
    });
    assert.equal(entry.category, 'dough_loss');
    assert.equal(entry.total_cost, 3000);
    assert.equal(entry.estimated_total, 0);
    assert.equal(entry.lines.length, 1);
    assert.equal(entry.lines[0].item_name, 'طحين');
    assert.equal(entry.lines[0].unit_cost, 1000);
    assert.equal(entry.lines[0].total_cost, 3000);

    assertSingleJournal(sys, 'wastage', entry.id, [
      { accountCode: '514', debit: 3000 },
      { accountCode: '104', credit: 3000 },
    ]);
    const inv = sys.listInventory()[0];
    assert.equal(inv.quantity, 7);
    assert.equal(inv.total_value, 7000);
    assert.equal(sys.getRawBalance('104'), 7000, 'subledger equals 104 ledger');
    assert.equal(sys.getCashBalance(), cashBefore, 'wastage never touches cash');

    const movement = sys.rawDb.prepare("SELECT * FROM inventory_movements WHERE movement_type = 'wastage'").all();
    assert.equal(movement.length, 1);
    assert.equal(movement[0].wastage_entry_id, entry.id);
    assert.equal(movement[0].quantity, 3);

    // Appears in P&L as its own expense, separate from COGS (501).
    const pl = sys.getReport('profit_and_loss', { preset: 'custom', from: '2027-01-01', to: '2027-01-31' });
    assert.ok(pl.rows.some((r) => r.code === '514' && r.amount === 3000 && r.section === 'مصروفات تشغيلية'));
    assert.equal(pl.totals.cogs, 0);
    assert.equal(pl.totals.net, 20000 - 3000);
    assertIntegrity(sys);
  });

  it('bad-quality finished bread without inventory item is quantity-only: no journal, estimated value reporting-only', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    const entry = sys.createWastageEntry({
      date: DA, category: 'bad_quality', notes: 'خبز ذو جودة رديئة',
      items: [{ item_name: 'خبز صاج', quantity: 12, unit_name: 'قطعة', estimated_unit_cost: 50 }],
    });
    assert.equal(entry.total_cost, 0);
    assert.equal(entry.estimated_total, 600);
    assert.equal(entry.lines[0].inventory_item_id, null);
    assert.equal(entry.lines[0].total_cost, 0);
    assert.equal(entry.lines[0].estimated_unit_cost, 50);
    assert.equal(activeJournalEntries(sys, 'wastage', entry.id).length, 0, 'no journal for quantity-only wastage');

    const inv = sys.listInventory().find((i) => i.id === flour.id);
    assert.equal(inv.quantity, 10, 'inventory untouched');
    assert.equal(sys.getRawBalance('104'), 10000);
    assert.equal(sys.getRawBalance('514'), 0);

    const summary = sys.wastageSummary();
    assert.equal(summary.count, 1);
    assert.equal(summary.total_cost, 0);
    assert.equal(summary.estimated_total, 600);
    assert.equal(summary.by_category[0].category, 'bad_quality');
    assertIntegrity(sys);
  });

  it('mixed entry journals only the inventory-linked portion', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    const entry = sys.createWastageEntry({
      date: DA, category: 'burnt',
      items: [
        { inventory_item_id: flour.id, quantity: 2 },
        { item_name: 'مناقيش', quantity: 5, unit_name: 'قطعة', estimated_unit_cost: 200 },
      ],
    });
    assert.equal(entry.total_cost, 2000);
    assert.equal(entry.estimated_total, 1000);
    assert.equal(entry.lines.length, 2);
    assertSingleJournal(sys, 'wastage', entry.id, [
      { accountCode: '514', debit: 2000 },
      { accountCode: '104', credit: 2000 },
    ]);
    assert.equal(sys.listInventory()[0].quantity, 8);
    assertIntegrity(sys);
  });

  it('rejects wastage above available stock (including merged duplicate lines) atomically', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    throwsCode(() => sys.createWastageEntry({
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: flour.id, quantity: 11 }],
    }), 'INSUFFICIENT_INVENTORY');
    throwsCode(() => sys.createWastageEntry({
      date: DA, category: 'dough_loss',
      items: [
        { inventory_item_id: flour.id, quantity: 6 },
        { inventory_item_id: flour.id, quantity: 5 },
      ],
    }), 'INSUFFICIENT_INVENTORY');
    throwsCode(() => sys.createWastageEntry({
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: 999999, quantity: 1 }],
    }), 'INVALID_ITEM');

    assert.equal(sys.listWastageEntries().length, 0);
    assert.equal(Number(sys.rawDb.prepare("SELECT COUNT(*) c FROM journal_entries WHERE reference_type = 'wastage'").get().c), 0);
    assert.equal(sys.listInventory()[0].quantity, 10);
    assertIntegrity(sys);
  });

  it('rejects invalid category, date, quantity, missing finished name, and bad estimated cost', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'nope', items: [{ inventory_item_id: flour.id, quantity: 1 }] }), 'INVALID_CATEGORY');
    throwsCode(() => sys.createWastageEntry({ date: '2025-01-01', category: 'dough_loss', items: [{ inventory_item_id: flour.id, quantity: 1 }] }), 'BEFORE_START_DATE');
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'dough_loss', items: [{ inventory_item_id: flour.id, quantity: 0 }] }), 'INVALID_QUANTITY');
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'dough_loss', items: [{ inventory_item_id: flour.id, quantity: -2 }] }), 'INVALID_QUANTITY');
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'bad_quality', items: [{ quantity: 3 }] }), 'INVALID_ITEM');
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'bad_quality', items: [{ item_name: 'خبز', quantity: 3, estimated_unit_cost: -5 }] }), 'INVALID_AMOUNT');
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'bad_quality', items: [{ item_name: 'خبز', quantity: 3, estimated_unit_cost: 1.5 }] }), 'INVALID_AMOUNT');
    throwsCode(() => sys.createWastageEntry({ date: DA, category: 'dough_loss', items: [] }), 'EMPTY_ITEMS');
    assert.equal(sys.listWastageEntries().length, 0);
    assertIntegrity(sys);
  });

  it('voiding a costed entry restores inventory and balances; voiding quantity-only works; double void rejected', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    const costed = sys.createWastageEntry({
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: flour.id, quantity: 4 }],
    });
    const qtyOnly = sys.createWastageEntry({
      date: DA, category: 'bad_quality',
      items: [{ item_name: 'خبز', quantity: 2, unit_name: 'قطعة' }],
    });
    assert.equal(sys.listInventory()[0].quantity, 6);

    const voided = sys.voidWastageEntry(costed.id, 'تسجيل خاطئ');
    assert.equal(voided.voided, true);
    assert.equal(sys.listInventory()[0].quantity, 10);
    assert.equal(sys.listInventory()[0].total_value, 10000);
    assert.equal(sys.getRawBalance('104'), 10000);
    assert.equal(sys.getRawBalance('514'), 0);
    assert.equal(activeJournalEntries(sys, 'wastage', costed.id).length, 0);
    assert.equal(sys.rawDb.prepare('SELECT COUNT(*) c FROM inventory_movements WHERE wastage_entry_id = ?').get(costed.id).c, 0);

    sys.voidWastageEntry(qtyOnly.id, 'تصحيح');
    assert.equal(sys.listWastageEntries().length, 0);
    assert.equal(sys.listWastageEntries({ includeVoided: true }).length, 2);
    throwsCode(() => sys.voidWastageEntry(costed.id), 'NOT_FOUND');
    throwsCode(() => sys.voidWastageEntry(qtyOnly.id), 'NOT_FOUND');
    assertIntegrity(sys);
  });

  it('full-consumption wastage clears the item value exactly (no rounding residue)', (t) => {
    const sys = makeSys(t);
    sys.createPurchase({
      date: '2027-01-03', payment_method: 'cash',
      items: [{ item_name: 'جبنة', quantity: 3, unit_price: 333 }],
    });
    const cheese = sys.listInventory()[0];
    const entry = sys.createWastageEntry({
      date: DA, category: 'spoiled',
      items: [{ inventory_item_id: cheese.id, quantity: 3 }],
    });
    assert.equal(entry.total_cost, 999);
    assert.equal(sys.listInventory()[0].quantity, 0);
    assert.equal(sys.listInventory()[0].total_value, 0);
    assert.equal(sys.getRawBalance('104'), 0);
    assertIntegrity(sys);
  });

  it('wastage report, dashboard, and CSV show journaled and estimated totals separately with Arabic categories', (t) => {
    const sys = makeSys(t);
    const flour = seedFlour(sys);
    sys.createWastageEntry({
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: flour.id, quantity: 2, unit_name: 'كغ' }],
    });
    sys.createWastageEntry({
      date: DA, category: 'bad_quality',
      items: [{ item_name: 'خبز صاج', quantity: 10, unit_name: 'قطعة', estimated_unit_cost: 25 }],
    });

    const report = sys.getReport('wastage', { preset: 'custom', from: '2027-01-01', to: '2027-01-31' });
    assert.match(report.title_ar, /الهالك/);
    assert.equal(report.rows.length, 2);
    assert.equal(report.totals.amount, 2000);
    assert.equal(report.totals.estimated_amount, 250);
    assert.equal(report.totals.count, 2);
    const breadRow = report.rows.find((r) => r.party === 'خبز صاج');
    assert.match(breadRow.type, /رديء/);
    assert.equal(breadRow.amount, 0);
    assert.equal(breadRow.estimated_amount, 250);
    assert.match(reportToCsv(report), /الهالك/);

    const dash = sys.getDashboard(DA);
    assert.equal(dash.today_wastage, 2000);
    assert.equal(dash.today_wastage_estimated, 250);
    assert.equal(dash.total_wastage, 2000);
    assert.equal(dash.current_month.wastage.total_cost, 2000);

    const inventoryReport = sys.getReport('inventory_purchases', { preset: 'custom', from: '2027-01-01', to: '2027-01-31' });
    assert.equal(inventoryReport.totals.wastage, 2000);
    assertIntegrity(sys);
  });

  it('command dispatch works through executeCommand', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('live.sqlite');
    const sys = ctx.open('live.sqlite');
    sys.createPurchase({
      date: '2027-01-03', payment_method: 'cash',
      items: [{ item_name: 'عجين', quantity: 5, unit_price: 400 }],
    });
    const dough = sys.listInventory()[0];
    const ok = executeCommand(dbPath, 'create_wastage_entry', {
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: dough.id, quantity: 2 }],
    });
    assert.equal(ok.ok, true, JSON.stringify(ok.error));
    assert.equal(ok.data.total_cost, 800);

    const listed = executeCommand(dbPath, 'list_wastage_entries', {});
    assert.equal(listed.data.length, 1);
    const summary = executeCommand(dbPath, 'wastage_summary', {});
    assert.equal(summary.data.total_cost, 800);
    const bad = executeCommand(dbPath, 'create_wastage_entry', {
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: dough.id, quantity: 99 }],
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'INSUFFICIENT_INVENTORY');

    const voided = executeCommand(dbPath, 'void_wastage_entry', { id: ok.data.id, reason: 'تصحيح' });
    assert.equal(voided.ok, true);
    assert.equal(executeCommand(dbPath, 'list_wastage_entries', {}).data.length, 0);
    assertIntegrity(sys);
  });

  it('migrates a legacy database whose inventory_movements predates wastage, preserving movements', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('legacy.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE inventory_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_item_id INTEGER NOT NULL,
      purchase_item_id INTEGER,
      movement_type TEXT NOT NULL CHECK (movement_type IN ('purchase_in', 'consumption', 'adjustment')),
      quantity REAL NOT NULL,
      unit_cost INTEGER NOT NULL,
      total_cost INTEGER NOT NULL,
      movement_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    legacy.close();

    const sys = ctx.open('legacy.sqlite');
    const cols = sys.rawDb.prepare('PRAGMA table_info(inventory_movements)').all().map((c) => c.name);
    assert.ok(cols.includes('wastage_entry_id'), 'additive wastage column migration applied');
    const sql = sys.rawDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='inventory_movements'").get().sql;
    assert.match(sql, /wastage/);

    sys.createPurchase({
      date: '2027-01-03', payment_method: 'cash',
      items: [{ item_name: 'طحين', quantity: 3, unit_price: 1000 }],
    });
    const entry = sys.createWastageEntry({
      date: DA, category: 'dough_loss',
      items: [{ inventory_item_id: sys.listInventory()[0].id, quantity: 1 }],
    });
    assert.equal(entry.total_cost, 1000);
    assert.equal(sys.listInventory()[0].quantity, 2);
    assertIntegrity(sys);
  });
});
