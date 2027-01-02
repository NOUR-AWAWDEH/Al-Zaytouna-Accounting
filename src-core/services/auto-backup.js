import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { createBackup, normalizeUserPath } from './backup.js';
import { getSetting, setSetting, withTransaction } from '../db/connection.js';
import { AppError, errors } from '../errors.js';

/**
 * Scheduled daily automatic backup (projectTasks.md, "New Task: Scheduled
 * Daily Automatic Backup"). All backup creation/validation is delegated to
 * backup.js; this module only decides when a backup is due, names and
 * prunes automatic files, and records the last result in settings.
 */
export const AUTO_BACKUP_FOLDER = 'C:\\Backup';
export const AUTO_BACKUP_TIME = '13:00';
export const AUTO_BACKUP_RETENTION_DAYS = 30;
export const AUTO_BACKUP_PREFIX = 'zaytouna-backup-auto-';

const AUTO_FILE_RE = /^zaytouna-backup-auto-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})\.sqlite$/i;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Local YYYY-MM-DD key for a Date (the owner's PC clock, not UTC). */
export function localDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Automatic backup file name for a moment in time, e.g. zaytouna-backup-auto-2027-01-05-130000.sqlite */
export function autoBackupFileName(date) {
  return `${AUTO_BACKUP_PREFIX}${localDateKey(date)}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}.sqlite`;
}

/** Parses an automatic backup file name back to a local Date, or null if it is not one. */
export function parseAutoBackupFileName(name) {
  const m = AUTO_FILE_RE.exec(String(name ?? ''));
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const date = new Date(y, mo - 1, d, h, mi, s);
  const valid = date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
    && date.getHours() === h && date.getMinutes() === mi && date.getSeconds() === s;
  return valid ? date : null;
}

/** Lists automatic backup files in a folder: [{ name, path, date }], oldest first. */
export function listAutoBackupFiles(folder) {
  const dir = resolve(normalizeUserPath(folder));
  if (!existsSync(dir)) return [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile())
    .map((e) => ({ name: e.name, path: join(dir, e.name), date: parseAutoBackupFileName(e.name) }))
    .filter((f) => f.date instanceof Date)
    .sort((a, b) => a.date - b.date);
}

/**
 * Restricts an automatic-backup folder (e.g. C:\Backup) to the current Windows
 * user, SYSTEM, and Administrators. Folders created under C:\ inherit
 * Authenticated Users:Modify, which would let other local accounts read or
 * tamper with full database backups. Best effort: backup creation must still
 * work if the ACL cannot be applied (e.g. non-NTFS or non-Windows).
 */
export function hardenBackupFolderPermissions(folder) {
  if (process.platform !== 'win32') return { hardened: false, reason: 'unsupported_platform' };
  const dir = resolve(normalizeUserPath(folder));
  if (!existsSync(dir)) return { hardened: false, reason: 'missing' };
  const whoami = spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'utf8', windowsHide: true,
  });
  const sidMatch = /(S-\d+(?:-\d+)+)/.exec(whoami.status === 0 ? whoami.stdout : '');
  if (!sidMatch) return { hardened: false, reason: 'user_sid_unavailable' };
  // Reset first so explicit ACEs (e.g. a pre-existing broad grant) are removed
  // before disabling inheritance and granting only the restricted principals.
  const reset = spawnSync('icacls.exe', [dir, '/reset'], { encoding: 'utf8', windowsHide: true });
  if (reset.status !== 0) return { hardened: false, reason: 'icacls_failed' };
  const result = spawnSync('icacls.exe', [
    dir,
    '/inheritance:r',
    '/grant:r', `*${sidMatch[1]}:(OI)(CI)F`,
    '/grant:r', '*S-1-5-18:(OI)(CI)F',
    '/grant:r', '*S-1-5-32-544:(OI)(CI)F',
    '/C',
  ], { encoding: 'utf8', windowsHide: true });
  return result.status === 0
    ? { hardened: true }
    : { hardened: false, reason: 'icacls_failed' };
}

export function hasAutoBackupForDate(folder, date) {
  const key = localDateKey(date);
  return listAutoBackupFiles(folder).some((f) => localDateKey(f.date) === key);
}

/** Deletes automatic backup files older than retentionDays. Manual backups are never matched. */
export function pruneAutoBackups(folder, now, retentionDays = AUTO_BACKUP_RETENTION_DAYS) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const deleted = [];
  const errorsList = [];
  for (const file of listAutoBackupFiles(folder)) {
    if (file.date >= cutoff) continue;
    try {
      unlinkSync(file.path);
      deleted.push(file.path);
    } catch {
      errorsList.push({ path: file.path, message_ar: 'تعذّر حذف النسخة الاحتياطية القديمة؛ يرجى المحاولة مرة أخرى' });
    }
  }
  return { deleted, errors: errorsList };
}

function parseScheduledTime(value) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? ''));
  if (!m) return { hours: 13, minutes: 0 };
  return { hours: Number(m[1]), minutes: Number(m[2]) };
}

/**
 * Pure due-date decision: disabled, not yet 13:00, already done today, or due.
 * A valid automatic file for today is the authority for "already done".
 */
export function decideAutoBackup({ enabled, scheduledTime = AUTO_BACKUP_TIME, now, todayFileExists = false }) {
  if (!enabled) return { due: false, reason: 'disabled' };
  const { hours, minutes } = parseScheduledTime(scheduledTime);
  const scheduledToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0);
  if (now < scheduledToday) return { due: false, reason: 'not_due' };
  if (todayFileExists) return { due: false, reason: 'already_done' };
  return { due: true, reason: 'due' };
}

export function getAutoBackupSettings(db) {
  return {
    enabled: getSetting(db, 'auto_backup_enabled', '0') === '1',
    scheduled_time: getSetting(db, 'auto_backup_time', AUTO_BACKUP_TIME) || AUTO_BACKUP_TIME,
    folder: getSetting(db, 'auto_backup_folder', AUTO_BACKUP_FOLDER) || AUTO_BACKUP_FOLDER,
    retention_days: Number(getSetting(db, 'auto_backup_retention_days', String(AUTO_BACKUP_RETENTION_DAYS))) || AUTO_BACKUP_RETENTION_DAYS,
    last_auto_backup_at: getSetting(db, 'last_auto_backup_at', '') || '',
    last_auto_backup_path: getSetting(db, 'last_auto_backup_path', '') || '',
    last_auto_backup_status: getSetting(db, 'last_auto_backup_status', '') || '',
    last_auto_backup_error_ar: getSetting(db, 'last_auto_backup_error_ar', '') || '',
  };
}

export function setAutoBackupEnabled(db, enabled) {
  withTransaction(db, () => {
    setSetting(db, 'auto_backup_enabled', enabled ? '1' : '0');
    if (!getSetting(db, 'auto_backup_time', '')) setSetting(db, 'auto_backup_time', AUTO_BACKUP_TIME);
    if (!getSetting(db, 'auto_backup_folder', '')) setSetting(db, 'auto_backup_folder', AUTO_BACKUP_FOLDER);
  });
  return getAutoBackupSettings(db);
}

function recordAutoBackupResult(db, now, status, path, errorAr = '') {
  withTransaction(db, () => {
    setSetting(db, 'last_auto_backup_at', now.toISOString());
    setSetting(db, 'last_auto_backup_path', path || '');
    setSetting(db, 'last_auto_backup_status', status);
    setSetting(db, 'last_auto_backup_error_ar', errorAr || '');
  });
}

/**
 * Runs the scheduled backup if it is due (called by the Windows Task
 * Scheduler job via auto-backup.mjs, and as a catch-up on app startup).
 * Returns { created, skipped, reason, ... } or throws the underlying
 * backup AppError after recording the failure and removing any partial file.
 */
export function runScheduledBackup(db, dbPath, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  if (Number.isNaN(now.getTime())) throw errors.invalidDate(options.now);

  const cfg = getAutoBackupSettings(db);
  const folder = resolve(normalizeUserPath(options.folder || cfg.folder || AUTO_BACKUP_FOLDER));
  const decision = decideAutoBackup({
    enabled: cfg.enabled,
    scheduledTime: cfg.scheduled_time,
    now,
    todayFileExists: hasAutoBackupForDate(folder, now),
  });
  if (!decision.due) {
    return {
      created: false, skipped: true, reason: decision.reason,
      folder, scheduled_time: cfg.scheduled_time, settings: cfg,
    };
  }

  const destination = join(folder, autoBackupFileName(now));
  if (existsSync(destination)) {
    return {
      created: false, skipped: true, reason: 'already_done',
      folder, scheduled_time: cfg.scheduled_time, settings: cfg,
    };
  }

  try { mkdirSync(folder, { recursive: true }); } catch { /* createBackup reports the Arabic path error */ }
  hardenBackupFolderPermissions(folder);

  let created;
  try {
    created = createBackup(db, destination, dbPath);
  } catch (error) {
    // A failed validation may leave a partial file behind: never count it.
    try { if (existsSync(destination)) unlinkSync(destination); } catch { /* ignore */ }
    const messageAr = error instanceof AppError
      ? error.messageAr
      : 'تعذّر إنشاء النسخة الاحتياطية المجدولة؛ يرجى المحاولة مرة أخرى';
    try { recordAutoBackupResult(db, now, 'failed', destination, messageAr); } catch { /* keep original error */ }
    throw error;
  }

  const prune = pruneAutoBackups(folder, now, cfg.retention_days);
  recordAutoBackupResult(db, now, 'success', created.path, '');
  return {
    created: true, skipped: false, reason: 'due',
    path: created.path, size_bytes: created.size_bytes, validation: created.validation,
    pruned: prune.deleted, prune_errors: prune.errors,
    folder, scheduled_time: cfg.scheduled_time,
    settings: getAutoBackupSettings(db),
  };
}
