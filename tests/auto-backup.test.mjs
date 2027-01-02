import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTempContext, executeCommand, assertIntegrity } from './helpers.mjs';

const autoBackup = await import(new URL('../src-core/services/auto-backup.js', import.meta.url).href);

const at = (y, mo, d, h = 13, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s);

describe('Scheduled daily automatic backup — naming and decision logic', () => {
  it('builds and parses automatic backup file names, rejecting manual/invalid names', () => {
    const name = autoBackup.autoBackupFileName(at(2027, 1, 5, 13, 0, 7));
    assert.equal(name, 'zaytouna-backup-auto-2027-01-05-130007.sqlite');
    const parsed = autoBackup.parseAutoBackupFileName(name);
    assert.equal(parsed.getFullYear(), 2027);
    assert.equal(parsed.getMonth(), 0);
    assert.equal(parsed.getDate(), 5);
    assert.equal(parsed.getHours(), 13);

    assert.equal(autoBackup.parseAutoBackupFileName('zaytouna-backup-2027-01-05.sqlite'), null);
    assert.equal(autoBackup.parseAutoBackupFileName('zaytouna-backup-auto-2027-13-40-130000.sqlite'), null);
    assert.equal(autoBackup.parseAutoBackupFileName('notes.txt'), null);
  });

  it('decides disabled / not_due / due / already_done from the 13:00 schedule', () => {
    assert.deepEqual(
      autoBackup.decideAutoBackup({ enabled: false, now: at(2027, 1, 5, 15) }),
      { due: false, reason: 'disabled' },
    );
    assert.deepEqual(
      autoBackup.decideAutoBackup({ enabled: true, now: at(2027, 1, 5, 12, 59, 59) }),
      { due: false, reason: 'not_due' },
    );
    assert.deepEqual(
      autoBackup.decideAutoBackup({ enabled: true, now: at(2027, 1, 5, 13, 0, 0) }),
      { due: true, reason: 'due' },
    );
    assert.deepEqual(
      autoBackup.decideAutoBackup({ enabled: true, now: at(2027, 1, 5, 18), todayFileExists: true }),
      { due: false, reason: 'already_done' },
    );
  });

  it('restricts automatic-backup folder ACLs to the current user, SYSTEM, and Administrators on Windows',
    { skip: process.platform !== 'win32' }, (t) => {
      const ctx = makeTempContext(t);
      const folder = ctx.path('AclBackup');
      mkdirSync(folder, { recursive: true });
      const broad = spawnSync('icacls.exe', [
        folder,
        '/grant', '*S-1-5-11:(OI)(CI)M',
        '/grant', '*S-1-1-0:(OI)(CI)M',
      ], { encoding: 'utf8', windowsHide: true });
      assert.equal(broad.status, 0);
      const result = autoBackup.hardenBackupFolderPermissions(folder);
      assert.equal(result.hardened, true);
      const escaped = folder.replace(/'/g, "''");
      const psEnv = { ...process.env };
      delete psEnv.PSModulePath;
      const acl = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-Acl -LiteralPath '${escaped}').Access | ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value }`,
      ], { encoding: 'utf8', windowsHide: true, env: psEnv });
      assert.equal(acl.status, 0, acl.stderr);
      const sids = acl.stdout.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      assert.ok(!sids.includes('S-1-5-11'), 'Authenticated Users must not have access');
      assert.ok(!sids.includes('S-1-1-0'), 'Everyone must not have access');
      assert.ok(sids.includes('S-1-5-18'), 'SYSTEM keeps access');
      assert.ok(sids.includes('S-1-5-32-544'), 'Administrators keep access');
      assert.equal(sids.length, 3, `unexpected extra principals: ${sids.join(', ')}`);
    });

  it('seeds safe defaults: disabled, 13:00, C:\\Backup, 30 days', (t) => {
    const ctx = makeTempContext(t);
    const sys = ctx.open('live.sqlite');
    const status = sys.getAutoBackupStatus();
    assert.equal(status.enabled, false);
    assert.equal(status.scheduled_time, '13:00');
    assert.equal(status.folder, 'C:\\Backup');
    assert.equal(status.retention_days, 30);
    assert.equal(status.last_auto_backup_status, '');
  });
});

describe('Scheduled daily automatic backup — run, catch-up, retention', () => {
  it('creates one validated backup after 13:00, skips duplicates the same day, prunes only old automatic files', (t) => {
    const ctx = makeTempContext(t);
    const sys = ctx.open('live.sqlite');
    const folder = ctx.path('Backup');
    sys.createSale({ date: '2027-01-05', amount: 10000, payment_method: 'cash' });

    // Disabled by default: due time alone creates nothing.
    const disabledRun = sys.runScheduledBackup({ now: at(2027, 1, 5, 14), folder });
    assert.equal(disabledRun.created, false);
    assert.equal(disabledRun.reason, 'disabled');
    assert.equal(existsSync(folder), false);

    sys.setAutoBackupEnabled(true);

    // Before 13:00: not due.
    const early = sys.runScheduledBackup({ now: at(2027, 1, 5, 12, 0), folder });
    assert.equal(early.created, false);
    assert.equal(early.reason, 'not_due');
    assert.equal(existsSync(folder), false);

    // At 13:00: creates a validated backup in the chosen folder.
    const created = sys.runScheduledBackup({ now: at(2027, 1, 5, 13, 0), folder });
    assert.equal(created.created, true);
    assert.equal(created.path, join(folder, 'zaytouna-backup-auto-2027-01-05-130000.sqlite'));
    assert.equal(created.validation.valid, true);
    assert.equal(sys.validateBackup(created.path).valid, true);
    assert.equal(sys.getSettings().last_auto_backup_status, 'success');
    assert.equal(sys.getSettings().last_auto_backup_path, created.path);

    // Same day again (catch-up re-launch): already done, no duplicate.
    const again = sys.runScheduledBackup({ now: at(2027, 1, 5, 18, 30), folder });
    assert.equal(again.created, false);
    assert.equal(again.reason, 'already_done');
    assert.equal(readdirSync(folder).filter((n) => n.startsWith('zaytouna-backup-auto-')).length, 1);

    // Seed an expired automatic file and a manual file, then run the next day.
    const oldAuto = join(folder, 'zaytouna-backup-auto-2026-11-20-130000.sqlite');
    const manual = join(folder, 'zaytouna-backup-2026-11-20.sqlite');
    writeFileSync(oldAuto, 'old automatic');
    writeFileSync(manual, 'manual must survive');
    const nextDay = sys.runScheduledBackup({ now: at(2027, 1, 6, 13, 0), folder });
    assert.equal(nextDay.created, true);
    assert.equal(existsSync(oldAuto), false, 'automatic backup older than 30 days pruned');
    assert.equal(existsSync(manual), true, 'manual backup never auto-deleted');
    assert.equal(existsSync(created.path), true, 'recent automatic backup kept');
    assert.ok(nextDay.pruned.includes(oldAuto));
    assertIntegrity(sys);
  });

  it('dispatcher commands work end-to-end against a persistent database file', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('dispatch.sqlite');
    const folder = ctx.path('Backup');
    mkdirSync(folder, { recursive: true });

    const enabled = executeCommand(dbPath, 'set_auto_backup_enabled', { enabled: true });
    assert.equal(enabled.ok, true);
    assert.equal(enabled.data.enabled, true);

    const run = executeCommand(dbPath, 'run_scheduled_backup', { now: at(2027, 2, 1, 13, 5).toISOString(), folder });
    assert.equal(run.ok, true);
    assert.equal(run.data.created, true);

    const dup = executeCommand(dbPath, 'run_scheduled_backup', { now: at(2027, 2, 1, 16, 0).toISOString(), folder });
    assert.equal(dup.ok, true);
    assert.equal(dup.data.created, false);
    assert.equal(dup.data.reason, 'already_done');

    const status = executeCommand(dbPath, 'get_auto_backup_status', {});
    assert.equal(status.ok, true);
    assert.equal(status.data.last_auto_backup_status, 'success');

    const off = executeCommand(dbPath, 'set_auto_backup_enabled', { enabled: false });
    assert.equal(off.data.enabled, false);
    const afterOff = executeCommand(dbPath, 'run_scheduled_backup', { now: at(2027, 2, 2, 14, 0).toISOString(), folder });
    assert.equal(afterOff.data.reason, 'disabled');
  });
});
