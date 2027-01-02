import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  makeSys, makeTempContext, assertArabic, throwsCode, captureError,
  assertSingleJournal, activeJournalEntries, assertIntegrity, executeCommand, executeCommandRaw,
} from './helpers.mjs';

const D1 = '2027-03-01';
const D2 = '2027-03-02';
const D3 = '2027-03-03';

function cashSale(sys, date, amount) {
  return sys.createSale({ date, amount, payment_method: 'cash' });
}

describe('Daily cash closing — missed days, late and combined closing', () => {
  it('scenario 1+11: normal daily closing; next day opening equals previous counted closing', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    const closed = sys.closeCashSession({ date: D1, actual_balance: 10000, as_of: D1 });
    assert.equal(closed.closing_method, 'actual');
    assert.equal(closed.closing_status, 'closed');
    assert.equal(closed.actual_source, 'counted');
    assert.equal(closed.actual_counted_balance, 10000);
    assert.equal(closed.derived_balance, null);
    assert.equal(closed.is_late, 0);
    assert.equal(closed.is_reconciled, 1);

    cashSale(sys, D2, 5000);
    const preview2 = sys.getCashPreview(D2);
    assert.equal(preview2.opening_balance, 10000, 'next-day opening = previous closing');
    assert.equal(preview2.expected_closing_balance, 15000);
    assert.deepEqual(preview2.skipped_unclosed_days, []);
    assertIntegrity(sys);
  });

  it('scenario 2: closing a zero-transaction day works and the empty day is never flagged unclosed', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 7000);
    sys.closeCashSession({ date: D1, actual_balance: 7000, as_of: D1 });

    const status = sys.getCashStatus(D2);
    assert.equal(status.has_unclosed_days, false);
    assert.equal(status.unclosed_count, 0);
    assert.equal(status.earliest_unclosed_date, null);

    const preview = sys.getCashPreview(D2);
    assert.equal(preview.cash_receipts, 0);
    assert.equal(preview.cash_payments, 0);
    assert.equal(preview.expected_closing_balance, 7000);
    const closed = sys.closeCashSession({ date: D2, actual_balance: 7000, as_of: D2 });
    assert.equal(closed.closing_method, 'actual');
    assert.equal(closed.difference, 0);
    assertIntegrity(sys);
  });

  it('scenarios 3+7: closing today while yesterday is unclosed is rejected atomically; explicit combined close then locks both days', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    cashSale(sys, D2, 5000);

    const preview = sys.getCashPreview(D2);
    assert.deepEqual(preview.skipped_unclosed_days.map((d) => d.date), [D1]);

    const err = throwsCode(
      () => sys.closeCashSession({ date: D2, actual_balance: 15000, as_of: D2 }),
      'COMBINED_CLOSE_OWNER_ONLY',
    );
    assertArabic(err.message_ar ?? err.message, 'skipped-days error');
    assert.equal(sys.listCashSessions().length, 0, 'rejected close writes nothing');
    assert.equal(sys.getCashBalance(), 15000, 'rejected close leaves balances untouched');

    const combined = sys.closeCashSession({ date: D2, actual_balance: 15000, as_of: D2 }, { role: 'owner' });
    assert.equal(combined.closing_method, 'combined');
    assert.equal(combined.actual_counted_balance, 15000);
    assert.equal(combined.opening_balance, 0);
    assert.equal(combined.cash_receipts, 15000);

    // The skipped day can no longer be closed separately, and is locked for edits.
    throwsCode(() => sys.closeCashSession({ date: D1, actual_balance: 10000, as_of: D2 }), 'SESSION_ALREADY_CLOSED');
    throwsCode(() => cashSale(sys, D1, 1000), 'PERIOD_CLOSED');
    assertIntegrity(sys);
  });

  it('scenario 4: skipping several unclosed days is reported with every date in status, preview and dashboard', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    cashSale(sys, D2, 5000);
    cashSale(sys, D3, 3000);

    const preview = sys.getCashPreview(D3);
    assert.deepEqual(preview.skipped_unclosed_days.map((d) => d.date), [D1, D2]);
    assert.equal(preview.earliest_unclosed_date, D1);

    const status = sys.getCashStatus(D3);
    assert.equal(status.has_unclosed_days, true);
    assert.equal(status.unclosed_count, 3);
    assert.equal(status.earliest_unclosed_date, D1);
    assert.equal(status.unclosed_days[0].expected_closing_balance, 10000);
    assert.equal(status.unclosed_days[2].expected_closing_balance, 18000);

    const dashboard = sys.getDashboard(D3);
    assert.equal(dashboard.unclosed_cash_count, 3);
    assert.equal(dashboard.earliest_unclosed_cash_date, D1);
    assert.equal(dashboard.unclosed_cash_days.length, 3);

    throwsCode(() => sys.closeCashSession({ date: D3, actual_balance: 18000, as_of: D3 }), 'COMBINED_CLOSE_OWNER_ONLY');
    const combined = sys.closeCashSession({ date: D3, actual_balance: 18000, as_of: D3 }, { role: 'owner' });
    assert.equal(combined.closing_method, 'combined');
    assert.equal(sys.listCashSessions().length, 1);
    assertIntegrity(sys);
  });

  it('scenario 8: closing the same day twice is rejected and keeps a single session', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 4000);
    sys.closeCashSession({ date: D1, actual_balance: 4000, as_of: D1 });
    throwsCode(() => sys.closeCashSession({ date: D1, actual_balance: 4000, as_of: D1 }), 'SESSION_ALREADY_CLOSED');
    assert.equal(sys.listCashSessions().length, 1);
    assertIntegrity(sys);
  });

  it('scenario 5: forgotten day closed late with a known counted actual, then the next day closes in order', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    cashSale(sys, D2, 5000);

    const late = sys.closeCashSession({
      date: D1, actual_balance: 9000, difference_note: 'عجز أمس — لم يُكتشف إلا اليوم', as_of: D2,
    });
    assert.equal(late.closing_method, 'actual');
    assert.equal(late.is_late, 1);
    assert.equal(late.difference, 1000);
    assertSingleJournal(sys, 'cash_session', late.id, [
      { accountCode: '5131', debit: 1000 }, { accountCode: '101', credit: 1000 },
    ]);
    throwsCode(() => cashSale(sys, D1, 1000), 'PERIOD_CLOSED');

    const preview2 = sys.getCashPreview(D2);
    assert.equal(preview2.opening_balance, 9000, 'opening after late close = late counted closing');
    assert.equal(preview2.expected_closing_balance, 14000);
    const closed2 = sys.closeCashSession({ date: D2, actual_balance: 14000, as_of: D2 });
    assert.equal(closed2.difference, 0);
    assert.equal(closed2.is_late, 0);
    assertIntegrity(sys);
  });

  it('scenario 6: derived (paper) close of a forgotten day stores no counted cash and the shortage surfaces on the next counted day', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    cashSale(sys, D2, 5000);

    // A derived close always requires an explanatory note.
    throwsCode(
      () => sys.closeCashSession({ date: D1, closing_method: 'derived', as_of: D2 }),
      'CASH_DIFFERENCE_NOTE_REQUIRED',
    );
    assert.equal(sys.listCashSessions().length, 0);

    const derived = sys.closeCashSession({
      date: D1, closing_method: 'derived',
      difference_note: 'لم يُعدّ نقد أمس منفصلاً؛ أُقفل بالمبلغ المحسوب من الحركات',
      as_of: D2,
    });
    assert.equal(derived.closing_method, 'derived');
    assert.equal(derived.closing_status, 'derived_unverified');
    assert.equal(derived.actual_source, 'derived');
    assert.equal(derived.actual_counted_balance, null, 'calculated balance is never counted cash');
    assert.equal(derived.derived_balance, 10000);
    assert.equal(derived.actual_closing_balance, 10000);
    assert.equal(derived.difference, 0);
    assert.equal(derived.is_reconciled, 0);
    assert.equal(derived.is_late, 1);
    assert.equal(activeJournalEntries(sys, 'cash_session', derived.id).length, 0, 'zero-difference derived close posts no journal');

    const preview2 = sys.getCashPreview(D2);
    assert.equal(preview2.opening_balance, 10000, 'next opening derives from the derived closing');
    assert.equal(preview2.expected_closing_balance, 15000);

    const closed2 = sys.closeCashSession({ date: D2, actual_balance: 14000, difference_note: 'عجز ظهر عند عدّ اليوم', as_of: D2 });
    assert.equal(closed2.difference, 1000, 'unexplained shortage is attributed to the counted day, not hidden in the derived day');
    assert.equal(sys.getCashBalance(D2), 14000);

    const status = sys.getCashStatus(D2);
    assert.equal(status.last_actual_balance, 14000);
    assertIntegrity(sys);
  });

  it('scenario 6b: derived close from a later physical count splits the intervening movements back; negative derivation is rejected atomically', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    cashSale(sys, D2, 5000);
    sys.createExpense({ date: D2, category: 'water', amount: 2000, payment_method: 'cash' });
    // Today (D2) physical count is 12500; net movements after D1 = +3000,
    // so derived D1 closing = 9500 against an expected 10000 (shortage 500).
    const derived = sys.closeCashSession({
      date: D1, closing_method: 'derived',
      today_actual_balance: 12500, count_date: D2,
      difference_note: 'اشُتق من عدّ نقد اليوم الثاني ناقصاً حركاته المسجلة',
      as_of: D2,
    });
    assert.equal(derived.derived_balance, 9500);
    assert.equal(derived.actual_counted_balance, null);
    assert.equal(derived.difference, 500);
    assertSingleJournal(sys, 'cash_session', derived.id, [
      { accountCode: '5131', debit: 500 }, { accountCode: '101', credit: 500 },
    ]);
    const preview2 = sys.getCashPreview(D2);
    assert.equal(preview2.opening_balance, 9500);
    assert.equal(preview2.expected_closing_balance, 12500);
    const closed2 = sys.closeCashSession({ date: D2, actual_balance: 12500, as_of: D2 });
    assert.equal(closed2.difference, 0);
    assertIntegrity(sys);

    const sys2 = makeSys(t);
    cashSale(sys2, D1, 10000);
    cashSale(sys2, D2, 5000);
    throwsCode(() => sys2.closeCashSession({
      date: D1, closing_method: 'derived', today_actual_balance: 1000, count_date: D2,
      difference_note: 'محاولة اشتقاق مستحيلة', as_of: D2,
    }), 'INVALID_DERIVED_CASH');
    throwsCode(() => sys2.closeCashSession({
      date: D1, closing_method: 'derived', today_actual_balance: 15000, count_date: D1,
      difference_note: 'تاريخ عدّ غير لاحق', as_of: D2,
    }), 'INVALID_DERIVED_CASH');
    assert.equal(sys2.listCashSessions().length, 0);
    assert.equal(sys2.getCashBalance(), 15000);
    assertIntegrity(sys2);
  });

  it('derived close of an overdrawn (negative book balance) day is rejected; a counted close handles it', (t) => {
    const sys = makeSys(t);
    sys.createExpense({ date: D1, category: 'rent', amount: 5000, payment_method: 'cash' });
    assert.equal(sys.getCashPreview(D1).expected_closing_balance, -5000);
    throwsCode(() => sys.closeCashSession({
      date: D1, closing_method: 'derived', difference_note: 'يوم سالب تقديري', as_of: D2,
    }), 'INVALID_DERIVED_CASH');
    assert.equal(sys.listCashSessions().length, 0);
    const closed = sys.closeCashSession({ date: D1, actual_balance: 0, difference_note: 'رصيد فعلي صفر بعد تجاوز المصروف', as_of: D1 });
    assert.equal(closed.difference, -5000);
    assert.equal(sys.getCashBalance(D1), 0);
    assertIntegrity(sys);
  });

  it('scenario 9: credit sales and credit purchases do not affect physical cash or unclosed days', (t) => {
    const sys = makeSys(t);
    sys.createSale({ date: D1, amount: 10000, payment_method: 'credit' });
    sys.createPurchase({ date: D1, payment_method: 'credit', items: [{ item_name: 'ق', quantity: 1, unit_price: 4000 }] });
    cashSale(sys, D1, 3000);

    const preview = sys.getCashPreview(D1);
    assert.equal(preview.cash_receipts, 3000);
    assert.equal(preview.cash_payments, 0);
    assert.equal(preview.expected_closing_balance, 3000);
    sys.closeCashSession({ date: D1, actual_balance: 3000, as_of: D1 });

    // A credit-only day is not an unclosed day and does not force a combined close.
    sys.createSale({ date: D2, amount: 8000, payment_method: 'credit' });
    assert.equal(sys.getCashStatus(D2).has_unclosed_days, false);
    cashSale(sys, D3, 2000);
    const preview3 = sys.getCashPreview(D3);
    assert.deepEqual(preview3.skipped_unclosed_days, []);
    const closed3 = sys.closeCashSession({ date: D3, actual_balance: 5000, as_of: D3 });
    assert.equal(closed3.closing_method, 'actual');
    assertIntegrity(sys);
  });

  it('scenario 10: owner and family withdrawals are cash outflows in the expected balance', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    sys.createWithdrawal({ date: D1, withdrawal_type: 'owner_personal', amount: 2500 });
    sys.createWithdrawal({ date: D1, withdrawal_type: 'family', amount: 1500, beneficiary: 'العائلة' });
    const preview = sys.getCashPreview(D1);
    assert.equal(preview.withdrawals, 4000);
    assert.equal(preview.cash_payments, 0);
    assert.equal(preview.expected_closing_balance, 6000);
    const closed = sys.closeCashSession({ date: D1, actual_balance: 6000, as_of: D1 });
    assert.equal(closed.withdrawals, 4000);
    assertIntegrity(sys);
  });

  it('scenario 11: opening continuity holds across an actual close followed by a derived close', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    sys.closeCashSession({ date: D1, actual_balance: 9000, difference_note: 'عجز أول يوم', as_of: D1 });
    cashSale(sys, D2, 5000);
    const derived = sys.closeCashSession({
      date: D2, closing_method: 'derived',
      difference_note: 'لم يُعدّ نقد اليوم الثاني', as_of: D3,
    });
    assert.equal(derived.opening_balance, 9000);
    assert.equal(derived.derived_balance, 14000);
    cashSale(sys, D3, 1000);
    const preview3 = sys.getCashPreview(D3);
    assert.equal(preview3.opening_balance, 14000, 'opening after a derived close equals its derived balance');
    assert.equal(preview3.expected_closing_balance, 15000);
    assertIntegrity(sys);
  });

  it('cash reconciliation report and dashboard status never present a derived balance as counted cash', (t) => {
    const sys = makeSys(t);
    cashSale(sys, D1, 10000);
    const derived = sys.closeCashSession({
      date: D1, closing_method: 'derived', difference_note: 'إغلاق تقديري لعدم العدّ', as_of: D2,
    });
    assert.ok(derived.id > 0);
    const status = sys.getCashStatus(D1);
    assert.equal(status.last_actual_balance, null);
    assert.equal(status.last_derived_balance, 10000);
    assert.equal(status.last_closing_method, 'derived');

    const report = sys.getReport('cash_reconciliation', { preset: 'custom', from: D1, to: D1 });
    assert.equal(report.rows.length, 1);
    const [row] = report.rows;
    assert.equal(row.closing_method, 'إغلاق تقديري');
    assert.equal(row.closing_status, 'تقديري غير موثّق بالعدّ');
    assert.equal(row.counted_actual, null);
    assert.equal(row.derived_balance, 10000);
    assertArabic(row.closing_method, 'report closing method');
    assertIntegrity(sys);
  });

  it('command dispatch: close_cash_session (derived) and get_cash_status expose the missed-day fields', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('live.sqlite');
    const sys = ctx.open('live.sqlite');
    cashSale(sys, D1, 10000);
    cashSale(sys, D2, 5000);
    sys.close();

    const before = executeCommand(dbPath, 'get_cash_status', { date: D2 });
    assert.equal(before.ok, true);
    assert.equal(before.data.earliest_unclosed_date, D1);
    assert.equal(before.data.unclosed_count, 2);

    const accountant = executeCommand(dbPath, 'create_user', {
      username: 'missed-days-accountant', display_name: 'محاسب', password: 'accountant-strong-password-123', role: 'accountant',
    });
    assert.equal(accountant.ok, true, accountant.error?.message_ar);
    const accountantToken = executeCommandRaw(dbPath, 'auth_login', {
      username: 'missed-days-accountant', password: 'accountant-strong-password-123',
    }).data.access_token;
    const skipped = executeCommand(dbPath, 'close_cash_session', { date: D2, actual_balance: 15000, allow_skipped_days: true }, { accessToken: accountantToken });
    assert.equal(skipped.ok, false);
    assert.equal(skipped.error.code, 'COMBINED_CLOSE_OWNER_ONLY');
    assertArabic(skipped.error?.message_ar ?? '', 'command skipped-days error');

    const closedDay1 = executeCommand(dbPath, 'close_cash_session', {
      date: D1, closing_method: 'derived', difference_note: 'عدّ مفقود — إغلاق تقديري', as_of: D2,
    });
    assert.equal(closedDay1.ok, true);
    assert.equal(closedDay1.data.closing_method, 'derived');
    assert.equal(closedDay1.data.actual_counted_balance, null);

    const closedDay2 = executeCommand(dbPath, 'close_cash_session', { date: D2, actual_balance: 15000 });
    assert.equal(closedDay2.ok, true);
    assert.equal(closedDay2.data.closing_method, 'actual');
  });

  it('migrates a legacy cash_sessions table (pre-method columns, old CHECKs), preserving sessions as counted closes', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('legacy.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE cash_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_date TEXT NOT NULL UNIQUE,
      opening_balance INTEGER NOT NULL CHECK (opening_balance >= 0),
      cash_receipts INTEGER NOT NULL CHECK (cash_receipts >= 0),
      cash_payments INTEGER NOT NULL CHECK (cash_payments >= 0),
      withdrawals INTEGER NOT NULL CHECK (withdrawals >= 0),
      expected_closing_balance INTEGER NOT NULL CHECK (expected_closing_balance >= 0),
      actual_closing_balance INTEGER NOT NULL CHECK (actual_closing_balance >= 0),
      difference INTEGER NOT NULL,
      difference_note TEXT NOT NULL DEFAULT '',
      is_reconciled INTEGER NOT NULL DEFAULT 1 CHECK (is_reconciled IN (0, 1)),
      closed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    legacy.prepare(`INSERT INTO cash_sessions
      (session_date, opening_balance, cash_receipts, cash_payments, withdrawals,
       expected_closing_balance, actual_closing_balance, difference, difference_note, closed_at)
      VALUES (?, 0, 10000, 0, 0, 10000, 9000, 1000, 'عجز قديم', '2027-03-01T20:00:00.000Z')`).run(D1);
    legacy.close();

    const sys = ctx.open('legacy.sqlite');
    const cols = sys.rawDb.prepare('PRAGMA table_info(cash_sessions)').all().map((c) => c.name);
    for (const col of ['closing_method', 'closing_status', 'actual_counted_balance', 'derived_balance', 'actual_source', 'is_late']) {
      assert.ok(cols.includes(col), `migration added ${col}`);
    }
    const sql = sys.rawDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='cash_sessions'").get().sql;
    assert.doesNotMatch(sql, /actual_closing_balance INTEGER NOT NULL CHECK/, 'old actual>=0 CHECK removed');

    const rows = sys.listCashSessions();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].session_date, D1);
    assert.equal(rows[0].actual_closing_balance, 9000);
    assert.equal(rows[0].actual_counted_balance, 9000, 'legacy rows backfilled as counted actuals');
    assert.equal(rows[0].closing_method, 'actual');
    assert.equal(rows[0].closing_status, 'closed');
    assert.equal(rows[0].derived_balance, null);
    assert.equal(sys.getCashPreview(D1).already_closed, true);
    assertIntegrity(sys);
  });
});
