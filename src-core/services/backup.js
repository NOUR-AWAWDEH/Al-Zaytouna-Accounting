import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, copyFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { AppError, errors } from '../errors.js';
import { verifyAllJournalsBalanced } from '../accounting/journal.js';

/** Manual backup: creates a consistent copy of the SQLite database via VACUUM INTO. */
export function createBackup(db, destinationPath, currentDbPath = null) {
  if (!destinationPath || typeof destinationPath !== 'string') {
    throw new AppError('INVALID_BACKUP_PATH', 'مسار حفظ النسخة الاحتياطية مطلوب');
  }
  const dest = resolve(destinationPath);
  if (currentDbPath && resolve(currentDbPath) === dest) {
    throw new AppError('BACKUP_SAME_FILE', 'لا يمكن حفظ النسخة الاحتياطية فوق ملف قاعدة البيانات الحالي');
  }
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(dest)) {
    throw new AppError('BACKUP_EXISTS', 'يوجد ملف في مسار النسخة الاحتياطية المختار؛ اختر اسماً آخر');
  }
  db.prepare('VACUUM INTO ?').run(dest);
  const validation = validateBackupFile(dest);
  return { path: dest, size_bytes: statSync(dest).size, validation };
}

/** Validates integrity and accounting consistency of a backup before restoring. */
export function validateBackupFile(backupPath) {
  if (!backupPath || !existsSync(backupPath)) {
    throw errors.invalidBackup();
  }
  let checkDb;
  try {
    checkDb = new DatabaseSync(backupPath, { readOnly: true });
    checkDb.exec('PRAGMA foreign_keys = ON');
    const integrity = checkDb.prepare('PRAGMA integrity_check').get().integrity_check;
    if (integrity !== 'ok') throw errors.invalidBackup();
    const required = ['accounts', 'journal_entries', 'journal_entry_lines', 'settings', 'sales', 'purchases', 'expenses'];
    for (const table of required) {
      const row = checkDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!row) throw errors.invalidBackup();
    }
    const accounts = checkDb.prepare('SELECT COUNT(*) AS c FROM accounts').get().c;
    if (accounts < 20) throw errors.invalidBackup();
    const journalCheck = verifyAllJournalsBalanced(checkDb);
    if (!journalCheck.valid) throw errors.invalidBackup();
    return { valid: true, integrity_check: integrity, accounts_count: Number(accounts), journal_check: journalCheck };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw errors.invalidBackup();
  } finally {
    try { checkDb?.close(); } catch { /* ignore */ }
  }
}

/**
 * Restores a validated backup over the target database file.
 * Caller must close the active database connection before calling this.
 */
export function restoreBackupFile(backupPath, targetPath) {
  const validation = validateBackupFile(backupPath);
  const target = resolve(targetPath);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(resolve(backupPath), target);
  // Remove stale WAL/SHM sidecars so SQLite does not replay outdated frames.
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${target}${suffix}`;
    if (existsSync(sidecar)) unlinkSync(sidecar);
  }
  return { path: target, validation };
}
