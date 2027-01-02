import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import {
  executeCommandRaw, makeTempContext, createSystem,
} from './helpers.mjs';
import { issueAccessToken, verifyAccessToken, authTokenConstants } from '../src-core/auth/jwt.js';

const OWNER = {
  username: 'owner-one',
  display_name: 'المالك الأول',
  password: 'a-strong-password-123',
};

function command(dbPath, name, payload = {}, accessToken = '') {
  return executeCommandRaw(dbPath, name, payload, { accessToken });
}

function setupOwner(dbPath, owner = OWNER) {
  const result = command(dbPath, 'auth_create_initial_owner', owner);
  assert.equal(result.ok, true, result.error?.message_ar);
  return result.data;
}

describe('Local authentication and role authorization', () => {
  it('creates exactly the first owner through the setup command and rejects a second setup', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-first-run.sqlite');
    assert.deepEqual(command(dbPath, 'auth_setup_status').data, { needs_setup: true });
    const created = setupOwner(dbPath);
    assert.equal(created.user.role, 'owner');
    assert.ok(created.access_token);
    assert.ok(created.refresh_token);
    assert.deepEqual(command(dbPath, 'auth_setup_status').data, { needs_setup: false });
    const second = command(dbPath, 'auth_create_initial_owner', {
      ...OWNER,
      username: 'owner-two',
    });
    assert.equal(second.ok, false);
    assert.equal(second.error.code, 'OWNER_ALREADY_EXISTS');
    assert.equal(command(dbPath, 'list_users', {}, created.access_token).data.length, 1);
  });

  it('hashes credentials and uses generic errors with persisted lockout after five failures', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-lockout.sqlite');
    setupOwner(dbPath);
    const sys = ctx.open('auth-lockout.sqlite');
    const stored = sys.rawDb.prepare('SELECT password_hash, password_salt, password_version FROM users').get();
    assert.notEqual(stored.password_hash, OWNER.password);
    assert.match(stored.password_hash, /^[\da-f]{128}$/);
    assert.match(stored.password_salt, /^[\da-f]{32}$/);
    assert.equal(Number(stored.password_version), 2);
    sys.close();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = command(dbPath, 'auth_login', { username: OWNER.username, password: 'wrong-password' });
      assert.equal(failed.ok, false);
      assert.match(failed.error.message_ar, /اسم المستخدم أو كلمة المرور غير صحيحة/);
    }
    const locked = command(dbPath, 'auth_login', OWNER);
    assert.equal(locked.ok, false);
    assert.equal(locked.error.code, 'INVALID_CREDENTIALS');

    const auditSys = ctx.open('auth-lockout.sqlite');
    const audit = auditSys.rawDb.prepare('SELECT * FROM auth_audit_log ORDER BY id').all();
    assert.ok(audit.some((row) => row.event_type === 'account_locked'));
    assert.ok(Date.parse(auditSys.rawDb.prepare('SELECT locked_until FROM users').get().locked_until) > Date.now());
    assert.ok(audit.every((row) => !row.metadata_json.includes(OWNER.password)));
    auditSys.close();
  });

  it('verifies legacy v1 hashes and upgrades them to stronger v2 on successful login', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-legacy-hash.sqlite');
    setupOwner(dbPath);
    const legacySalt = randomBytes(16);
    const legacyHash = scryptSync(OWNER.password, legacySalt, 64, {
      N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024,
    });
    const sys = ctx.open('auth-legacy-hash.sqlite');
    sys.rawDb.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_version = 1`).run(
      legacyHash.toString('hex'), legacySalt.toString('hex'),
    );
    sys.close();

    const wrong = command(dbPath, 'auth_login', { username: OWNER.username, password: 'wrong-password' });
    assert.equal(wrong.error.code, 'INVALID_CREDENTIALS');
    let check = ctx.open('auth-legacy-hash.sqlite');
    assert.equal(Number(check.rawDb.prepare('SELECT password_version FROM users').get().password_version), 1);
    check.close();

    const login = command(dbPath, 'auth_login', OWNER);
    assert.equal(login.ok, true, login.error?.message_ar);
    check = ctx.open('auth-legacy-hash.sqlite');
    const upgraded = check.rawDb.prepare('SELECT password_hash, password_salt, password_version FROM users').get();
    assert.equal(Number(upgraded.password_version), 2);
    assert.notEqual(upgraded.password_hash, legacyHash.toString('hex'));
    assert.notEqual(upgraded.password_salt, legacySalt.toString('hex'));
    check.close();

    const again = command(dbPath, 'auth_login', OWNER);
    assert.equal(again.ok, true, again.error?.message_ar);
  });

  it('uses uniform errors and comparable work for unknown usernames, wrong passwords, and locked accounts', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-enumeration.sqlite');
    setupOwner(dbPath);
    const ownerSession = command(dbPath, 'auth_login', OWNER);
    assert.equal(ownerSession.ok, true);
    const inactive = command(dbPath, 'create_user', {
      username: 'inactive-user',
      display_name: 'موقوف',
      password: 'inactive-strong-password-123',
      role: 'read_only',
    }, ownerSession.data.access_token);
    assert.equal(inactive.ok, true, inactive.error?.message_ar);
    const disabled = command(dbPath, 'update_user', {
      id: inactive.data.id,
      display_name: inactive.data.display_name,
      role: inactive.data.role,
      is_active: false,
    }, ownerSession.data.access_token);
    assert.equal(disabled.ok, true, disabled.error?.message_ar);

    const timeIt = (payload) => {
      const started = process.hrtime.bigint();
      const result = command(dbPath, 'auth_login', payload);
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      return { result, elapsedMs };
    };

    const unknown = timeIt({ username: 'no-such-username', password: 'wrong-password' });
    const wrong = timeIt({ username: OWNER.username, password: 'wrong-password' });
    const inactiveAttempt = timeIt({ username: 'inactive-user', password: 'wrong-password' });
    const expected = 'اسم المستخدم أو كلمة المرور غير صحيحة';
    for (const attempt of [unknown, wrong, inactiveAttempt]) {
      assert.equal(attempt.result.ok, false);
      assert.equal(attempt.result.error.code, 'INVALID_CREDENTIALS');
      assert.equal(attempt.result.error.message_ar, expected);
      assert.ok(attempt.elapsedMs > 150, `expected scrypt work, got ${attempt.elapsedMs.toFixed(1)}ms`);
    }
    const times = [unknown.elapsedMs, wrong.elapsedMs, inactiveAttempt.elapsedMs];
    assert.ok(Math.max(...times) / Math.min(...times) < 2.5,
      `failure timings differ too much: ${times.map((v) => v.toFixed(1)).join(', ')}ms`);

    for (let i = 0; i < 4; i += 1) {
      command(dbPath, 'auth_login', { username: OWNER.username, password: 'wrong-password' });
    }
    const locked = timeIt(OWNER);
    assert.equal(locked.result.ok, false);
    assert.equal(locked.result.error.code, 'INVALID_CREDENTIALS');
    assert.equal(locked.result.error.message_ar, expected);

    const lockedWrong = timeIt({ username: OWNER.username, password: 'wrong-password' });
    assert.equal(lockedWrong.result.error.code, 'INVALID_CREDENTIALS');
    assert.equal(lockedWrong.result.error.message_ar, expected);

    // The inactive user stayed inactive and the lockout did not create sessions.
    const users = command(dbPath, 'list_users', {}, ownerSession.data.access_token);
    assert.equal(users.data.length, 2);
    assert.equal(users.data.find((user) => user.username === 'inactive-user').is_active, false);
  });

  it('issues expiring signed access tokens and rejects tampering', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-jwt.sqlite');
    const session = setupOwner(dbPath);
    const sys = ctx.open('auth-jwt.sqlite');
    const user = sys.rawDb.prepare('SELECT * FROM users WHERE id = ?').get(session.user.id);
    const token = issueAccessToken(user, 1000);
    assert.equal(verifyAccessToken(token, 1001).userId, session.user.id);
    assert.throws(() => verifyAccessToken(token, 1000 + authTokenConstants.accessTtlSeconds + 1), { code: 'AUTH_REQUIRED' });
    const parts = token.split('.');
    parts[2] = `${parts[2][0] === 'a' ? 'b' : 'a'}${parts[2].slice(1)}`;
    assert.throws(() => verifyAccessToken(parts.join('.'), 1001), { code: 'AUTH_REQUIRED' });
  });

  it('rotates refresh tokens and revokes a token family after reuse', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-refresh.sqlite');
    const first = setupOwner(dbPath);
    const rotated = command(dbPath, 'auth_refresh', { refresh_token: first.refresh_token });
    assert.equal(rotated.ok, true, rotated.error?.message_ar);
    assert.notEqual(rotated.data.refresh_token, first.refresh_token);

    const replay = command(dbPath, 'auth_refresh', { refresh_token: first.refresh_token });
    assert.equal(replay.ok, false);
    assert.equal(replay.error.code, 'INVALID_REFRESH_TOKEN');
    const afterReplay = command(dbPath, 'auth_refresh', { refresh_token: rotated.data.refresh_token });
    assert.equal(afterReplay.ok, false);
  });

  it('enforces role permissions in the core and rejects denied writes without side effects', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-permissions.sqlite');
    const owner = setupOwner(dbPath);
    const accountant = command(dbPath, 'create_user', {
      username: 'accountant-one',
      display_name: 'محاسب',
      password: 'another-strong-password-123',
      role: 'accountant',
    }, owner.access_token);
    const reader = command(dbPath, 'create_user', {
      username: 'reader-one',
      display_name: 'قارئ',
      password: 'read-only-strong-password',
      role: 'read_only',
    }, owner.access_token);
    assert.equal(accountant.ok, true);
    assert.equal(reader.ok, true);
    const readerSession = command(dbPath, 'auth_login', {
      username: 'reader-one',
      password: 'read-only-strong-password',
    });
    const before = ctx.open('auth-permissions.sqlite');
    const countBefore = Number(before.rawDb.prepare('SELECT COUNT(*) AS count FROM sales').get().count);
    before.close();

    const denied = command(dbPath, 'create_sale', {
      date: '2026-03-01', amount: 1000, payment_method: 'cash',
    }, readerSession.data.access_token);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'PERMISSION_DENIED');
    // Read-only users can load public UI settings and view the chart of
    // accounts journal without producing permission errors.
    const readerToken = readerSession.data.access_token;
    assert.equal(command(dbPath, 'get_settings', {}, readerToken).error.code, 'PERMISSION_DENIED');
    const publicSettings = command(dbPath, 'get_public_settings', {}, readerToken);
    assert.equal(publicSettings.ok, true, publicSettings.error?.message_ar);
    assert.equal(typeof publicSettings.data.business_name, 'string');
    assert.equal('auto_backup_enabled' in publicSettings.data, false);
    assert.equal(command(dbPath, 'get_journal', {}, readerToken).ok, true);
    assert.equal(command(dbPath, 'get_accounts', {}, readerToken).ok, true);
    assert.equal(command(dbPath, 'get_cash_status', {}, readerToken).error.code, 'PERMISSION_DENIED');
    const after = ctx.open('auth-permissions.sqlite');
    const countAfter = Number(after.rawDb.prepare('SELECT COUNT(*) AS count FROM sales').get().count);
    after.close();
    assert.equal(countAfter, countBefore);

    const accountSession = command(dbPath, 'auth_login', {
      username: 'accountant-one',
      password: 'another-strong-password-123',
    });
    const forbiddenSettings = command(dbPath, 'get_settings', {}, accountSession.data.access_token);
    assert.equal(forbiddenSettings.ok, false);
    assert.equal(forbiddenSettings.error.code, 'PERMISSION_DENIED');
    assert.equal(command(dbPath, 'sales_summary', {}, accountSession.data.access_token).ok, true);
    assert.equal(command(dbPath, 'list_liability_payments', {}, accountSession.data.access_token).ok, true);
    assert.equal(command(dbPath, 'run_scheduled_backup', {}, accountSession.data.access_token).error.code, 'PERMISSION_DENIED');
    const allowedSale = command(dbPath, 'create_sale', {
      date: '2026-03-01', amount: 1000, payment_method: 'cash',
    }, accountSession.data.access_token);
    assert.equal(allowedSale.ok, true, allowedSale.error?.message_ar);
  });

  it('prevents disabling or demoting the last active owner', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-last-owner.sqlite');
    const owner = setupOwner(dbPath);
    const user = command(dbPath, 'list_users', {}, owner.access_token).data[0];
    const result = command(dbPath, 'update_user', {
      id: user.id,
      display_name: user.display_name,
      role: 'accountant',
      is_active: true,
    }, owner.access_token);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'LAST_ACTIVE_OWNER');
  });

  it('does not accept caller-supplied internal backup authority markers', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-internal-command.sqlite');
    setupOwner(dbPath);
    const result = executeCommandRaw(dbPath, 'run_scheduled_backup', {}, {
      internalInvocation: 'scheduled-backup',
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'AUTH_REQUIRED');
  });

  it('forces reauthentication after password change and backup restore', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-session-invalidation.sqlite');
    const owner = setupOwner(dbPath);
    const changed = command(dbPath, 'change_password', {
      current_password: OWNER.password,
      new_password: 'a-different-strong-password-456',
    }, owner.access_token);
    assert.equal(changed.ok, true, changed.error?.message_ar);
    assert.equal(command(dbPath, 'get_settings', {}, owner.access_token).error.code, 'AUTH_REQUIRED');
    assert.equal(command(dbPath, 'auth_refresh', { refresh_token: owner.refresh_token }).ok, false);

    const newLogin = command(dbPath, 'auth_login', {
      username: OWNER.username,
      password: 'a-different-strong-password-456',
    });
    assert.equal(newLogin.ok, true, newLogin.error?.message_ar);
    const backupPath = ctx.path('auth-snapshot.sqlite');
    const backup = command(dbPath, 'create_backup', { destination_path: backupPath }, newLogin.data.access_token);
    assert.equal(backup.ok, true, backup.error?.message_ar);
    const sale = command(dbPath, 'create_sale', {
      date: '2026-03-02', amount: 1500, payment_method: 'cash',
    }, newLogin.data.access_token);
    assert.equal(sale.ok, true, sale.error?.message_ar);
    const restore = command(dbPath, 'restore_backup', { backup_path: backupPath }, newLogin.data.access_token);
    assert.equal(restore.ok, true, restore.error?.message_ar);
    assert.equal(command(dbPath, 'get_settings', {}, newLogin.data.access_token).error.code, 'AUTH_REQUIRED');
    assert.equal(command(dbPath, 'auth_refresh', { refresh_token: newLogin.data.refresh_token }).ok, false);
  });

  it('deletes a user, revokes access, and preserves security and money audit history', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-delete.sqlite');
    const owner = setupOwner(dbPath);
    const created = command(dbPath, 'create_user', {
      username: 'delete-me',
      display_name: 'محاسب للحذف',
      password: 'another-strong-password-123',
      role: 'accountant',
    }, owner.access_token);
    assert.equal(created.ok, true, created.error?.message_ar);
    const session = command(dbPath, 'auth_login', {
      username: 'delete-me',
      password: 'another-strong-password-123',
    });
    assert.equal(session.ok, true, session.error?.message_ar);
    const sale = command(dbPath, 'create_sale', {
      date: '2026-03-01', amount: 1200, payment_method: 'cash',
    }, session.data.access_token);
    assert.equal(sale.ok, true, sale.error?.message_ar);

    const deleted = command(dbPath, 'delete_user', { user_id: created.data.id }, owner.access_token);
    assert.equal(deleted.ok, true, deleted.error?.message_ar);
    assert.deepEqual(deleted.data, { deleted: true, id: created.data.id });

    const users = command(dbPath, 'list_users', {}, owner.access_token);
    assert.equal(users.data.some((user) => user.id === created.data.id), false);
    assert.equal(command(dbPath, 'get_settings', {}, session.data.access_token).error.code, 'AUTH_REQUIRED');
    assert.equal(command(dbPath, 'auth_login', {
      username: 'delete-me',
      password: 'another-strong-password-123',
    }).ok, false);

    const audit = command(dbPath, 'list_auth_audit', { limit: 100 }, owner.access_token);
    assert.equal(audit.ok, true);
    const deletionEvent = audit.data.find((row) => row.event_type === 'user_deleted');
    assert.ok(deletionEvent);
    assert.equal(deletionEvent.username, OWNER.username);
    assert.ok(audit.data.some((row) => row.event_type === 'login_succeeded' && row.username === 'delete-me'),
      'deleted user audit rows keep the acting username');

    const moneyAudit = command(dbPath, 'list_money_audit', { limit: 100 }, owner.access_token);
    assert.equal(moneyAudit.ok, true, moneyAudit.error?.message_ar);
    const saleAudit = moneyAudit.data.find((row) => row.command === 'create_sale');
    assert.ok(saleAudit);
    assert.equal(saleAudit.actor_user_id, null);
    assert.equal(saleAudit.actor_username, 'delete-me');
    assert.equal(saleAudit.actor_display_name, 'محاسب للحذف');
  });

  it('protects self-deletion, the last active owner, and non-owner deletion requests', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-delete-guards.sqlite');
    const owner = setupOwner(dbPath);
    const selfDelete = command(dbPath, 'delete_user', { user_id: owner.user.id }, owner.access_token);
    assert.equal(selfDelete.ok, false);
    assert.equal(selfDelete.error.code, 'SELF_DELETE_FORBIDDEN');

    const sys = ctx.open('auth-delete-guards.sqlite');
    assert.throws(() => sys.deleteUser(owner.user.id), { code: 'LAST_ACTIVE_OWNER' });
    sys.close();

    const accountant = command(dbPath, 'create_user', {
      username: 'delete-accountant',
      display_name: 'محاسب',
      password: 'another-strong-password-123',
      role: 'accountant',
    }, owner.access_token);
    assert.equal(accountant.ok, true, accountant.error?.message_ar);
    const session = command(dbPath, 'auth_login', {
      username: 'delete-accountant',
      password: 'another-strong-password-123',
    });
    const denied = command(dbPath, 'delete_user', { user_id: owner.user.id }, session.data.access_token);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'PERMISSION_DENIED');
    assert.ok(command(dbPath, 'list_users', {}, owner.access_token).data.some((user) => user.id === owner.user.id));
  });

  it('lets only the owner clear the security audit log', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('auth-clear-audit.sqlite');
    const owner = setupOwner(dbPath);
    const accountant = command(dbPath, 'create_user', {
      username: 'accountant-clear',
      display_name: 'محاسب',
      password: 'another-strong-password-123',
      role: 'accountant',
    }, owner.access_token);
    assert.equal(accountant.ok, true);
    const accountantSession = command(dbPath, 'auth_login', {
      username: 'accountant-clear',
      password: 'another-strong-password-123',
    });
    assert.equal(command(dbPath, 'clear_auth_audit', {}, accountantSession.data.access_token).error.code, 'PERMISSION_DENIED');
    const before = command(dbPath, 'list_auth_audit', { limit: 100 }, owner.access_token);
    assert.ok(before.data.length > 0);
    assert.equal(before.data[0].username, 'accountant-clear');
    assert.ok(before.data.some((row) => row.username === OWNER.username));
    const cleared = command(dbPath, 'clear_auth_audit', {}, owner.access_token);
    assert.equal(cleared.ok, true, cleared.error?.message_ar);
    assert.equal(cleared.data.deleted, before.data.length);
    assert.equal(command(dbPath, 'list_auth_audit', { limit: 100 }, owner.access_token).data.length, 0);
  });
});
