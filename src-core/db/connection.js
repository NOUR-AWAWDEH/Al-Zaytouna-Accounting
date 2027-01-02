import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACCOUNTS, DEFAULT_SETTINGS } from './accounts.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = readFileSync(resolve(__dirname, 'schema.sql'), 'utf8');

const insertAccount = `INSERT OR IGNORE INTO accounts
  (code, name_ar, name_en, type, parent_code, is_system, is_active)
  VALUES (?, ?, ?, ?, ?, 1, 1)`;

const insertSetting = `INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`;

/**
 * Opens (or creates) the local SQLite database, applies the schema and seeds
 * the approved chart of accounts and default settings.
 * @param {string} dbPath - Absolute path to .sqlite file, or ':memory:' for tests.
 * @returns {DatabaseSync}
 */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  db.exec(SCHEMA_SQL);
  // Safe additive migration for databases created before optional sale product names existed.
  const saleColumns = db.prepare('PRAGMA table_info(sales)').all().map((c) => c.name);
  if (!saleColumns.includes('product_name')) {
    db.exec("ALTER TABLE sales ADD COLUMN product_name TEXT NOT NULL DEFAULT ''");
  }
  // Safe additive migration for databases created before manual COGS entries existed.
  const movementColumns = db.prepare('PRAGMA table_info(inventory_movements)').all().map((c) => c.name);
  if (!movementColumns.includes('cogs_entry_id')) {
    db.exec('ALTER TABLE inventory_movements ADD COLUMN cogs_entry_id INTEGER REFERENCES cogs_entries(id) ON DELETE RESTRICT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_cogs ON inventory_movements(cogs_entry_id)');
  migrateInventoryMovementsWastage(db);
  db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_wastage ON inventory_movements(wastage_entry_id)');
  migrateCashSessionsClosing(db);
  migratePricingAnalysisMaterialUnits(db);
  migrateExpensesCategorySalaries(db);
  migrateMoneyAuditDeleteTrigger(db);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const account of ACCOUNTS) {
      db.prepare(insertAccount).run(
        account.code,
        account.name_ar,
        account.name_en,
        account.type,
        account.parent_code,
      );
    }
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      db.prepare(insertSetting).run(key, value);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  return db;
}

/**
 * Updates databases created before user deletion existed so the append-only
 * money_audit_log trigger permits only the FK ON DELETE SET NULL link clear
 * (all snapshot columns and all other fields must remain unchanged).
 */
function migrateMoneyAuditDeleteTrigger(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_money_audit_no_update'").get();
  if (!row?.sql || row.sql.includes('NEW.actor_user_id IS NULL')) return;
  db.exec('DROP TRIGGER trg_money_audit_no_update');
  db.exec(`CREATE TRIGGER trg_money_audit_no_update
    BEFORE UPDATE ON money_audit_log
    WHEN NOT (
      OLD.actor_user_id IS NOT NULL
      AND NEW.actor_user_id IS NULL
      AND NEW.id IS OLD.id
      AND NEW.occurred_at IS OLD.occurred_at
      AND NEW.actor_username IS OLD.actor_username
      AND NEW.actor_display_name IS OLD.actor_display_name
      AND NEW.actor_role IS OLD.actor_role
      AND NEW.command IS OLD.command
      AND NEW.reference_type IS OLD.reference_type
      AND NEW.reference_id IS OLD.reference_id
      AND NEW.status IS OLD.status
      AND NEW.summary_ar IS OLD.summary_ar
      AND NEW.details_json IS OLD.details_json
    )
    BEGIN
      SELECT RAISE(ABORT, 'MONEY_AUDIT_APPEND_ONLY');
    END`);
}

/**
 * Rebuilds inventory_movements when it predates wastage: adds the
 * wastage_entry_id column and allows movement_type 'wastage' (SQLite CHECK
 * constraints cannot be altered in place). All columns are preserved; missing
 * optional columns (cogs_entry_id on very old databases) default to NULL.
 * No table references inventory_movements, so the rebuild is safe.
 */
function migrateInventoryMovementsWastage(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'inventory_movements'").get();
  const cols = db.prepare('PRAGMA table_info(inventory_movements)').all().map((c) => c.name);
  if (row?.sql?.includes("'wastage'") && cols.includes('wastage_entry_id')) return;
  const has = (name) => (cols.includes(name) ? name : null);
  const selectFor = (name, fallback) => has(name) ?? fallback;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE inventory_movements_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
      purchase_item_id INTEGER REFERENCES purchase_items(id) ON DELETE SET NULL,
      cogs_entry_id INTEGER REFERENCES cogs_entries(id) ON DELETE RESTRICT,
      wastage_entry_id INTEGER REFERENCES wastage_entries(id) ON DELETE RESTRICT,
      movement_type TEXT NOT NULL CHECK (movement_type IN ('purchase_in', 'consumption', 'wastage', 'adjustment')),
      quantity REAL NOT NULL,
      unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
      total_cost INTEGER NOT NULL CHECK (total_cost >= 0),
      movement_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    db.exec(`INSERT INTO inventory_movements_new
      (id, inventory_item_id, purchase_item_id, cogs_entry_id, wastage_entry_id, movement_type, quantity, unit_cost, total_cost, movement_date, created_at)
      SELECT ${selectFor('id', 'NULL')}, ${selectFor('inventory_item_id', 'NULL')},
        ${selectFor('purchase_item_id', 'NULL')}, ${selectFor('cogs_entry_id', 'NULL')}, NULL,
        ${selectFor('movement_type', "'adjustment'")}, ${selectFor('quantity', '0')},
        ${selectFor('unit_cost', '0')}, ${selectFor('total_cost', '0')},
        ${selectFor('movement_date', "''")}, ${selectFor('created_at', "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")}
      FROM inventory_movements`);
    db.exec('DROP TABLE inventory_movements');
    db.exec('ALTER TABLE inventory_movements_new RENAME TO inventory_movements');
    db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_date ON inventory_movements(movement_date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_cogs ON inventory_movements(cogs_entry_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_wastage ON inventory_movements(wastage_entry_id)');
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

/**
 * Rebuilds cash_sessions when it predates profitable cash closing checks or
 * the actual/derived/combined closing-method columns. Historical rows are
 * preserved and backfilled as physically counted actual closes (their stored
 * actual balance was a counted figure). No other table references
 * cash_sessions, so the rebuild is safe.
 */
function migrateCashSessionsClosing(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cash_sessions'").get();
  if (!row?.sql) return;
  const cols = db.prepare('PRAGMA table_info(cash_sessions)').all().map((c) => c.name);
  const required = ['actual_counted_balance', 'derived_balance', 'closing_method', 'closing_status', 'actual_source', 'is_late'];
  const missing = !required.every((c) => cols.includes(c));
  const legacyChecks = row.sql.includes('expected_closing_balance INTEGER NOT NULL CHECK (expected_closing_balance >= 0)')
    || row.sql.includes('actual_closing_balance INTEGER NOT NULL CHECK (actual_closing_balance >= 0)');
  if (!missing && !legacyChecks) return;
  const has = (name) => (cols.includes(name) ? name : null);
  const selectFor = (name, fallback) => has(name) ?? fallback;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE cash_sessions_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_date TEXT NOT NULL UNIQUE,
      opening_balance INTEGER NOT NULL CHECK (opening_balance >= 0),
      cash_receipts INTEGER NOT NULL CHECK (cash_receipts >= 0),
      cash_payments INTEGER NOT NULL CHECK (cash_payments >= 0),
      withdrawals INTEGER NOT NULL CHECK (withdrawals >= 0),
      expected_closing_balance INTEGER NOT NULL,
      actual_closing_balance INTEGER,
      actual_counted_balance INTEGER CHECK (actual_counted_balance IS NULL OR actual_counted_balance >= 0),
      derived_balance INTEGER,
      closing_method TEXT NOT NULL DEFAULT 'actual' CHECK (closing_method IN ('actual', 'derived', 'combined')),
      closing_status TEXT NOT NULL DEFAULT 'closed' CHECK (closing_status IN ('closed', 'derived_unverified')),
      actual_source TEXT NOT NULL DEFAULT 'counted' CHECK (actual_source IN ('counted', 'derived')),
      is_late INTEGER NOT NULL DEFAULT 0 CHECK (is_late IN (0, 1)),
      difference INTEGER NOT NULL,
      difference_note TEXT NOT NULL DEFAULT '',
      is_reconciled INTEGER NOT NULL DEFAULT 1 CHECK (is_reconciled IN (0, 1)),
      closed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    db.exec(`INSERT INTO cash_sessions_new
      (id, session_date, opening_balance, cash_receipts, cash_payments, withdrawals,
       expected_closing_balance, actual_closing_balance, actual_counted_balance, derived_balance,
       closing_method, closing_status, actual_source, is_late,
       difference, difference_note, is_reconciled, closed_at)
      SELECT ${selectFor('id', 'NULL')}, ${selectFor('session_date', "''")},
        ${selectFor('opening_balance', '0')}, ${selectFor('cash_receipts', '0')},
        ${selectFor('cash_payments', '0')}, ${selectFor('withdrawals', '0')},
        ${selectFor('expected_closing_balance', '0')}, ${selectFor('actual_closing_balance', 'NULL')},
        ${selectFor('actual_counted_balance', selectFor('actual_closing_balance', 'NULL'))},
        ${selectFor('derived_balance', 'NULL')},
        ${selectFor('closing_method', "'actual'")},
        ${has('closing_status') ?? "(CASE WHEN COALESCE(is_reconciled, 1) = 1 THEN 'closed' ELSE 'derived_unverified' END)"},
        ${has('actual_source') ?? (has('closing_method') ? "(CASE WHEN closing_method = 'derived' THEN 'derived' ELSE 'counted' END)" : "'counted'")},
        ${has('is_late') ?? "(CASE WHEN date(closed_at) > session_date THEN 1 ELSE 0 END)"},
        ${selectFor('difference', '0')}, ${selectFor('difference_note', "''")},
        ${selectFor('is_reconciled', '1')},
        ${selectFor('closed_at', "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")}
      FROM cash_sessions`);
    db.exec('DROP TABLE cash_sessions');
    db.exec('ALTER TABLE cash_sessions_new RENAME TO cash_sessions');
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_cash_difference_note
      BEFORE INSERT ON cash_sessions
      WHEN NEW.difference != 0 AND length(trim(NEW.difference_note)) = 0
      BEGIN
        SELECT RAISE(ABORT, 'CASH_DIFFERENCE_NOTE_REQUIRED');
      END`);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

/**
 * Adds the higher-precision material cost column to pricing_analyses on
 * databases created before it existed. Existing agorot values are converted
 * exactly (1 agorot = 1000 units at 100000 units per NIS).
 */
function migratePricingAnalysisMaterialUnits(db) {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pricing_analyses'").get();
  if (!table) return;
  const cols = db.prepare('PRAGMA table_info(pricing_analyses)').all().map((c) => c.name);
  if (!cols.includes('material_cost_units')) {
    db.exec('ALTER TABLE pricing_analyses ADD COLUMN material_cost_units INTEGER NOT NULL DEFAULT 0 CHECK (material_cost_units >= 0)');
    db.exec('UPDATE pricing_analyses SET material_cost_units = material_cost_agorots * 1000');
  }
  if (!cols.includes('ingredients_json')) {
    db.exec("ALTER TABLE pricing_analyses ADD COLUMN ingredients_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!cols.includes('batch_yield')) {
    db.exec('ALTER TABLE pricing_analyses ADD COLUMN batch_yield INTEGER NOT NULL DEFAULT 1 CHECK (batch_yield >= 1)');
  }
  if (!cols.includes('packaging_cost_units')) {
    db.exec('ALTER TABLE pricing_analyses ADD COLUMN packaging_cost_units INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cost_units >= 0)');
  }
  if (!cols.includes('target_percentage_bp')) {
    db.exec('ALTER TABLE pricing_analyses ADD COLUMN target_percentage_bp INTEGER NOT NULL DEFAULT 3000 CHECK (target_percentage_bp BETWEEN 1 AND 10000)');
  }
}

/**
 * Adds the 'salaries' expense category on databases created before it existed.
 * SQLite CHECK constraints cannot be altered in place, so the expenses table is
 * rebuilt with all existing rows preserved. No table references expenses.
 */
function migrateExpensesCategorySalaries(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'expenses'").get();
  if (!row?.sql || row.sql.includes("'salaries'")) return;
  const cols = db.prepare('PRAGMA table_info(expenses)').all().map((c) => c.name);
  const has = (name) => (cols.includes(name) ? name : null);
  const selectFor = (name, fallback) => has(name) ?? fallback;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE expenses_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN (
        'electricity', 'firewood', 'water', 'cleaning', 'maintenance',
        'transportation', 'marketing', 'rent', 'gas', 'packaging', 'salaries', 'other'
      )),
      amount INTEGER NOT NULL CHECK (amount > 0),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'credit')),
      description TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
      void_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`);
    db.exec(`INSERT INTO expenses_new
      (id, expense_date, category, amount, payment_method, description, notes,
       is_voided, void_reason, created_at, updated_at)
      SELECT ${selectFor('id', 'NULL')}, ${selectFor('expense_date', "''")},
        ${selectFor('category', "'other'")}, ${selectFor('amount', '0')},
        ${selectFor('payment_method', "'cash'")}, ${selectFor('description', "''")},
        ${selectFor('notes', "''")}, ${selectFor('is_voided', '0')},
        ${selectFor('void_reason', 'NULL')},
        ${selectFor('created_at', "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")},
        ${selectFor('updated_at', "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")}
      FROM expenses`);
    db.exec('DROP TABLE expenses');
    db.exec('ALTER TABLE expenses_new RENAME TO expenses');
    db.exec('CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date, is_voided)');
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run(key, String(value));
}

// Active transaction depth per connection. Nested withTransaction calls use
// savepoints, so an outer transaction (e.g. the dispatcher writing the money
// audit row alongside a service mutation) can roll back the whole change atomically.
const transactionDepth = new WeakMap();

/** Runs fn inside a SQLite transaction, rolling back on any error. */
export function withTransaction(db, fn) {
  const depth = transactionDepth.get(db) ?? 0;
  if (depth > 0) {
    const savepoint = `sp_${depth}`;
    db.exec(`SAVEPOINT ${savepoint}`);
    transactionDepth.set(db, depth + 1);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      return result;
    } catch (error) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      } catch {
        // Rollback may already have happened due to constraint failure.
      }
      throw error;
    } finally {
      transactionDepth.set(db, depth);
    }
  }
  db.exec('BEGIN IMMEDIATE');
  transactionDepth.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Rollback may already have happened due to constraint failure.
    }
    throw error;
  } finally {
    transactionDepth.delete(db);
  }
}
