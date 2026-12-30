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
  // Safe additive migration for databases created before manual COGS entries existed.
  const movementColumns = db.prepare('PRAGMA table_info(inventory_movements)').all().map((c) => c.name);
  if (!movementColumns.includes('cogs_entry_id')) {
    db.exec('ALTER TABLE inventory_movements ADD COLUMN cogs_entry_id INTEGER REFERENCES cogs_entries(id) ON DELETE RESTRICT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_cogs ON inventory_movements(cogs_entry_id)');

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

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run(key, String(value));
}

/** Runs fn inside a SQLite transaction, rolling back on any error. */
export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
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
  }
}
