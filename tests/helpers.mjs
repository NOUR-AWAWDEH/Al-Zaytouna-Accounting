import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

const coreModule = await import(new URL('../src-core/index.js', import.meta.url).href);
export const createSystem = coreModule.createSystem;
export const executeCommandRaw = coreModule.executeCommand;
const executeScheduledBackup = coreModule.executeScheduledBackup;
process.env.AZ_AUTH_SIGNING_KEY ||= randomBytes(32).toString('hex');
const testTokens = new Map();
const TEST_OWNER = Object.freeze({
  username: 'test-owner',
  display_name: 'مالك الاختبار',
  password: 'test-password-for-automated-suite',
});

function testAccessToken(dbPath) {
  if (dbPath === ':memory:') return null;
  if (testTokens.has(dbPath)) return testTokens.get(dbPath);
  const setup = executeCommandRaw(dbPath, 'auth_setup_status');
  if (!setup.ok) return null;
  const auth = setup.data.needs_setup
    ? executeCommandRaw(dbPath, 'auth_create_initial_owner', TEST_OWNER)
    : executeCommandRaw(dbPath, 'auth_login', TEST_OWNER);
  if (!auth.ok) return null;
  testTokens.set(dbPath, auth.data.access_token);
  return auth.data.access_token;
}

/** Existing accounting tests run as an explicitly bootstrapped owner. */
export function executeCommand(dbPath, command, payload = {}, context = {}) {
  if (['auth_setup_status', 'auth_create_initial_owner', 'auth_login', 'auth_refresh', 'auth_logout'].includes(command)) {
    return executeCommandRaw(dbPath, command, payload, context);
  }
  const accessToken = context.accessToken || testAccessToken(dbPath);
  const testContext = { ...context, accessToken };
  if (command === 'run_scheduled_backup') return executeScheduledBackup(dbPath, payload);
  return executeCommandRaw(dbPath, command, payload, testContext);
}

const journalModule = await import(new URL('../src-core/accounting/journal.js', import.meta.url).href);
export const verifyAllJournalsBalanced = journalModule.verifyAllJournalsBalanced;
export const postJournal = journalModule.postJournal;

const reportsModule = await import(new URL('../src-core/services/reports.js', import.meta.url).href);
export const reportToCsv = reportsModule.reportToCsv;

// Enumerated spec ranges: 6 assets + 4 liabilities + 2 equity + 1 revenue + 12 expenses = 25 codes.
export const MAIN_ACCOUNT_CODES = [
  '101', '102', '103', '104', '105', '106',
  '201', '202', '203', '204',
  '301', '302',
  '401',
  '501', '502', '503', '504', '505', '506', '507', '508', '509', '510', '511', '512',
];

const TEMP_BASE = join(tmpdir(), 'opencode');

export function makeSys(t) {
  const sys = createSystem(':memory:');
  t.after(() => {
    try { sys.close(); } catch { /* already closed */ }
  });
  return sys;
}

export function makeTempContext(t) {
  mkdirSync(TEMP_BASE, { recursive: true });
  const dir = mkdtempSync(join(TEMP_BASE, 'zitona-test-'));
  const systems = new Set();
  t.after(() => {
    for (const sys of systems) {
      try { sys.close(); } catch { /* already closed */ }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return {
    dir,
    path(name) { return join(dir, name); },
    open(name = 'live.sqlite') {
      const sys = createSystem(join(dir, name));
      systems.add(sys);
      return sys;
    },
  };
}

export function assertArabic(text, label = 'text') {
  assert.equal(typeof text, 'string', `${label} should be a string`);
  assert.ok(text.trim().length > 0, `${label} should not be empty`);
  assert.match(text, /[\u0600-\u06FF]/, `${label} should contain Arabic characters: ${text}`);
}

export function captureError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  assert.fail('Expected function to throw an error, but it succeeded');
}

export function throwsCode(fn, code) {
  const err = captureError(fn);
  assert.equal(err?.code, code, `Expected error code "${code}", got "${err?.code}" (${err?.message})`);
  return err;
}

export function creditBalance(sys, code, asOfDate = null) {
  return 0 - sys.getRawBalance(code, asOfDate);
}

export function activeJournalEntries(sys, referenceType, referenceId) {
  const rows = sys.rawDb.prepare(`
    SELECT id, entry_date, reference_type, reference_id, description, total_debit, total_credit, is_voided
    FROM journal_entries
    WHERE is_voided = 0 AND reference_type = ? AND reference_id = ?
    ORDER BY id`).all(referenceType, referenceId);
  const lineStmt = sys.rawDb.prepare(
    'SELECT account_code, debit, credit FROM journal_entry_lines WHERE entry_id = ? ORDER BY id',
  );
  return rows.map((r) => ({
    ...r,
    total_debit: Number(r.total_debit),
    total_credit: Number(r.total_credit),
    lines: lineStmt.all(r.id).map((l) => ({
      account_code: l.account_code,
      debit: Number(l.debit),
      credit: Number(l.credit),
    })),
  }));
}

export function assertSingleJournal(sys, refType, refId, expectedLines) {
  const entries = activeJournalEntries(sys, refType, refId);
  assert.equal(entries.length, 1, `Expected exactly 1 active journal for ${refType}#${refId}, got ${entries.length}`);
  const entry = entries[0];
  assert.equal(entry.is_voided, 0);
  assert.ok(entry.total_debit > 0, 'journal total debit must be positive');
  assert.equal(entry.total_debit, entry.total_credit, 'journal header balanced');

  const sumDebit = entry.lines.reduce((s, l) => s + l.debit, 0);
  const sumCredit = entry.lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(sumDebit, sumCredit, 'sum of line debits equals sum of line credits');
  assert.equal(sumDebit, entry.total_debit, 'line sum matches header total_debit');
  assert.equal(sumCredit, entry.total_credit, 'line sum matches header total_credit');
  for (const line of entry.lines) {
    assert.ok((line.debit > 0 && line.credit === 0) || (creditOnly(line)), 'each line is one-sided');
  }

  if (expectedLines) {
    const normalize = (lines) => lines
      .map((l) => ({
        account_code: l.accountCode ?? l.account_code,
        debit: l.debit ?? 0,
        credit: l.credit ?? 0,
      }))
      .sort((a, b) => a.account_code.localeCompare(b.account_code));
    assert.deepEqual(
      entry.lines.map((l) => ({ account_code: l.account_code, debit: l.debit, credit: l.credit })).sort((a, b) => a.account_code.localeCompare(b.account_code)),
      normalize(expectedLines),
      `journal lines mismatch for ${refType}#${refId}`,
    );
  }
  return entry;
}

function creditOnly(line) {
  return line.credit > 0 && line.debit === 0;
}

/** Full accounting & database integrity audit used after scenarios. */
export function assertIntegrity(sys) {
  assert.equal(Number(sys.rawDb.prepare('PRAGMA foreign_keys').get().foreign_keys), 1, 'foreign_keys pragma enabled');
  assert.deepEqual(sys.rawDb.prepare('PRAGMA foreign_key_check').all(), [], 'no foreign key violations');

  const check = verifyAllJournalsBalanced(sys.rawDb);
  assert.equal(check.valid, true, `verifyAllJournalsBalanced failed: ${JSON.stringify(check.errors)}`);
  assert.deepEqual(check.errors, []);
  assert.equal(sys.health().journal_check.valid, true);

  const activeRows = sys.rawDb.prepare(`
    SELECT je.id, je.total_debit, je.total_credit,
      (SELECT COALESCE(SUM(debit), 0) FROM journal_entry_lines WHERE entry_id = je.id) AS sum_d,
      (SELECT COALESCE(SUM(credit), 0) FROM journal_entry_lines WHERE entry_id = je.id) AS sum_c,
      (SELECT COUNT(*) FROM journal_entry_lines WHERE entry_id = je.id) AS line_count
    FROM journal_entries je WHERE je.is_voided = 0`).all();
  assert.equal(activeRows.length, check.checked, 'verifyAllJournalsBalanced checks every active journal');
  for (const row of activeRows) {
    assert.equal(Number(row.sum_d), Number(row.sum_c), `journal #${row.id} line debits equal credits`);
    assert.ok(Number(row.sum_d) > 0, `journal #${row.id} has positive amounts`);
    assert.equal(Number(row.total_debit), Number(row.sum_d), `journal #${row.id} header matches lines`);
    assert.equal(Number(row.total_credit), Number(row.sum_c), `journal #${row.id} header matches lines`);
    assert.ok(Number(row.line_count) >= 2, `journal #${row.id} has at least 2 lines`);
  }

  const tb = sys.getTrialBalance();
  const totalDebit = tb.reduce((s, r) => s + Number(r.total_debit), 0);
  const totalCredit = tb.reduce((s, r) => s + Number(r.total_credit), 0);
  assert.equal(totalDebit, totalCredit, 'trial balance total debits equal total credits');
}

export const SNAPSHOT_TABLES = [
  'accounts', 'settings', 'journal_entries', 'journal_entry_lines',
  'sales', 'purchases', 'purchase_items', 'inventory_items', 'inventory_movements',
  'cogs_entries', 'cogs_entry_lines',
  'wastage_entries', 'wastage_entry_lines',
  'expenses', 'funding', 'withdrawals', 'withdrawal_settlements',
  'liabilities', 'liability_payments', 'cash_sessions',
];

export function snapshotDb(sys) {
  const snap = {};
  for (const table of SNAPSHOT_TABLES) {
    snap[table] = sys.rawDb.prepare(`SELECT * FROM ${table} ORDER BY 1`).all().map((r) => ({ ...r }));
  }
  return snap;
}
