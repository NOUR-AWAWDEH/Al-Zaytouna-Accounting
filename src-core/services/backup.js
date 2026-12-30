import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, copyFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { AppError, errors } from '../errors.js';
import { verifyAllJournalsBalanced } from '../accounting/journal.js';
import { defaultDbPath } from '../db/paths.js';

/**
 * Sanitizes a hand-typed Windows path: strips surrounding quotes (Explorer
 * "Copy as path" adds them) and collapses accidentally doubled drive
 * prefixes such as D:\D:\backups\file.sqlite -> D:\backups\file.sqlite,
 * which otherwise fail with a raw ENOENT mkdir error.
 */
export function normalizeUserPath(input) {
  if (typeof input !== 'string') return input;
  let p = input.trim().replace(/^"(.*)"$/, '$1').trim();
  const doubledDrive = /^([a-zA-Z]:)(?:[\\/]*\1)+[\\/]*/;
  while (doubledDrive.test(p)) p = p.replace(doubledDrive, '$1\\');
  return p;
}

function mkdirForFile(filePath) {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
  } catch {
    throw new AppError('INVALID_BACKUP_PATH', 'تعذّر إنشاء مجلد النسخة الاحتياطية في المسار المحدد؛ تأكد من صحة المسار ومن صلاحيات الوصول إلى القرص');
  }
}

/**
 * Default backup location when the user leaves the destination empty
 * (browser/dev mode has no file dialog): always the standard backups folder
 * next to the default database under %LOCALAPPDATA% (usually on drive C),
 * even when the live database file itself is stored elsewhere.
 */
export function defaultBackupPath(currentDbPath = null) {
  const baseDir = currentDbPath === ':memory:'
    ? process.cwd()
    : dirname(defaultDbPath());
  const now = new Date().toISOString();
  const stamp = `${now.slice(0, 10)}-${now.slice(11, 19).replace(/:/g, '')}`;
  let dest = resolve(baseDir, 'backups', `zaytouna-backup-${stamp}.sqlite`);
  let counter = 1;
  while (existsSync(dest)) {
    dest = resolve(baseDir, 'backups', `zaytouna-backup-${stamp}-${counter}.sqlite`);
    counter += 1;
  }
  return dest;
}

/** Manual backup: creates a consistent copy of the SQLite database via VACUUM INTO. */
export function createBackup(db, destinationPath, currentDbPath = null) {
  if (!destinationPath || typeof destinationPath !== 'string' || !destinationPath.trim()) {
    destinationPath = defaultBackupPath(currentDbPath);
  }
  const dest = resolve(normalizeUserPath(destinationPath));
  if (currentDbPath && resolve(currentDbPath) === dest) {
    throw new AppError('BACKUP_SAME_FILE', 'لا يمكن حفظ النسخة الاحتياطية فوق ملف قاعدة البيانات الحالي');
  }
  mkdirForFile(dest);
  if (existsSync(dest)) {
    throw new AppError('BACKUP_EXISTS', 'يوجد ملف في مسار النسخة الاحتياطية المختار؛ اختر اسماً آخر');
  }
  db.prepare('VACUUM INTO ?').run(dest);
  const validation = validateBackupFile(dest);
  return { path: dest, size_bytes: statSync(dest).size, validation };
}

/** Validates integrity and accounting consistency of a backup before restoring. */
export function validateBackupFile(backupPath) {
  backupPath = normalizeUserPath(backupPath);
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
  backupPath = normalizeUserPath(backupPath);
  const validation = validateBackupFile(backupPath);
  const target = resolve(targetPath);
  mkdirForFile(target);
  copyFileSync(resolve(backupPath), target);
  // Remove stale WAL/SHM sidecars so SQLite does not replay outdated frames.
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${target}${suffix}`;
    if (existsSync(sidecar)) unlinkSync(sidecar);
  }
  return { path: target, validation };
}
