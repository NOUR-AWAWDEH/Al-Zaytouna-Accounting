import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import { withTransaction } from '../db/connection.js';
import {
  hashPassword, passwordNeedsRehash, validatePassword, verifyDummyPassword, verifyPassword,
} from '../auth/password.js';
import { authTokenConstants, issueAccessToken, verifyAccessToken } from '../auth/jwt.js';
import { ROLE, ROLE_LABELS, visiblePermissions } from '../auth/permissions.js';

const LOCK_THRESHOLD = 5;
const LOCK_SECONDS = 15 * 60;
const ROLES = new Set(Object.values(ROLE));

function nowIso() {
  return new Date().toISOString();
}

function normalizeUsername(value) {
  if (typeof value !== 'string') throw new AppError('INVALID_USERNAME', 'اسم المستخدم غير صالح');
  const username = value.normalize('NFKC').trim().toLocaleLowerCase('und');
  if (username.length < 3 || username.length > 64 || /[\u0000-\u001f\u007f]/u.test(username)) {
    throw new AppError('INVALID_USERNAME', 'يجب أن يتراوح اسم المستخدم بين 3 و64 حرفاً');
  }
  return username;
}

function safeUser(row) {
  return {
    id: Number(row.id),
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    role_label: ROLE_LABELS[row.role] || ROLE_LABELS[ROLE.READ_ONLY],
    is_active: Boolean(row.is_active),
    last_login_at: row.last_login_at,
  };
}

function audit(db, userId, eventType, success, status, messageAr, metadata = {}) {
  const safeMetadata = {};
  for (const key of [
    'username', 'role', 'target_user_id', 'command',
    'fiscal_year', 'journal_entry_id', 'closing_entry_created',
    'actor_username', 'actor_display_name',
  ]) {
    const value = metadata[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      safeMetadata[key] = value;
    }
  }
  if (userId != null) {
    const actor = db.prepare('SELECT username, display_name FROM users WHERE id = ?').get(userId);
    if (actor) {
      safeMetadata.actor_username = actor.username;
      safeMetadata.actor_display_name = actor.display_name;
    }
  }
  db.prepare(`INSERT INTO auth_audit_log
    (user_id, event_type, occurred_at, success, status, message_ar, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(userId ?? null, eventType, nowIso(), success ? 1 : 0, status, messageAr, JSON.stringify(safeMetadata));
}

/** Records a sanitized operational/security audit event from another service. */
export function recordAuditEvent(db, userId, eventType, success, status, messageAr, metadata = {}) {
  audit(db, userId, eventType, success, status, messageAr, metadata);
}

function publicAuthResult(db, user, now = Date.now()) {
  const refreshToken = randomBytes(32).toString('base64url');
  const familyId = randomUUID();
  const expiresAt = new Date(now + authTokenConstants.refreshTtlSeconds * 1000).toISOString();
  db.prepare(`INSERT INTO refresh_tokens
    (user_id, token_hash, family_id, expires_at, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(user.id, hashRefreshToken(refreshToken), familyId, expiresAt, nowIso(), nowIso());
  return {
    access_token: issueAccessToken(user, Math.floor(now / 1000)),
    refresh_token: refreshToken,
    expires_in: authTokenConstants.accessTtlSeconds,
    user: safeUser(user),
    permissions: visiblePermissions(user.role),
  };
}

export function hashRefreshToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function getAuthSetupStatus(db) {
  const count = Number(db.prepare('SELECT COUNT(*) AS count FROM users').get().count);
  return { needs_setup: count === 0 };
}

export function createInitialOwner(db, data) {
  const username = normalizeUsername(data?.username);
  const displayName = typeof data?.display_name === 'string' ? data.display_name.trim() : '';
  if (!displayName || displayName.length > 100) {
    throw new AppError('INVALID_DISPLAY_NAME', 'يرجى إدخال اسم ظاهر صالح لا يتجاوز 100 حرف');
  }
  const credentials = hashPassword(data?.password);
  return withTransaction(db, () => {
    const existing = Number(db.prepare('SELECT COUNT(*) AS count FROM users').get().count);
    if (existing !== 0) throw new AppError('OWNER_ALREADY_EXISTS', 'تم إعداد النظام مسبقاً؛ لا يمكن إنشاء مالك أول مرة أخرى');
    const result = db.prepare(`INSERT INTO users
      (username, display_name, password_hash, password_salt, password_version, role, is_active)
      VALUES (?, ?, ?, ?, ?, 'owner', 1)`)
      .run(username, displayName, credentials.password_hash, credentials.password_salt, credentials.password_version);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
    audit(db, user.id, 'initial_owner_created', true, 'ok', 'تم إنشاء حساب المالك الأول', { username, role: ROLE.OWNER });
    return publicAuthResult(db, user);
  });
}

export function login(db, data) {
  let username = '';
  try { username = normalizeUsername(data?.username); } catch { /* use the same public error for all credential failures */ }
  // Every credential failure returns this exact error and performs comparable
  // scrypt work, so clients cannot distinguish unknown usernames, disabled
  // accounts, wrong passwords, or locked accounts.
  const genericError = () => new AppError('INVALID_CREDENTIALS', 'اسم المستخدم أو كلمة المرور غير صحيحة');

  const result = withTransaction(db, () => {
    const now = Date.now();
    const user = username
      ? db.prepare('SELECT * FROM users WHERE username = ?').get(username)
      : null;
    if (!user || !user.is_active) {
      verifyDummyPassword();
      audit(db, null, 'login_failed', false, 'INVALID_CREDENTIALS', 'فشلت محاولة تسجيل الدخول', { username });
      return { failure: 'INVALID_CREDENTIALS' };
    }

    // Always verify the password first (even while locked) so timing does not
    // reveal account existence or lock status.
    const passwordOk = verifyPassword(
      data?.password, user.password_salt, user.password_hash, user.password_version,
    );
    if (user.locked_until && Date.parse(user.locked_until) > now) {
      audit(db, user.id, 'login_locked', false, 'ACCOUNT_LOCKED', 'الحساب مقفل مؤقتاً بعد محاولات دخول فاشلة');
      return { failure: 'INVALID_CREDENTIALS', locked: true };
    }

    if (!passwordOk) {
      const attempts = Number(user.failed_login_attempts || 0) + 1;
      const lockedUntil = attempts >= LOCK_THRESHOLD ? new Date(now + LOCK_SECONDS * 1000).toISOString() : null;
      db.prepare(`UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ?
        WHERE id = ?`).run(attempts, lockedUntil, nowIso(), user.id);
      audit(db, user.id, lockedUntil ? 'account_locked' : 'login_failed', false,
        lockedUntil ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS',
        lockedUntil ? 'تم قفل الحساب مؤقتاً بعد محاولات دخول فاشلة' : 'فشلت محاولة تسجيل الدخول',
        { username });
      return { failure: 'INVALID_CREDENTIALS', locked: Boolean(lockedUntil) };
    }

    const loginAt = nowIso();
    const rehash = passwordNeedsRehash(user.password_version);
    if (rehash) {
      const credentials = hashPassword(data?.password);
      db.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_version = ?,
        failed_login_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ?
        WHERE id = ?`).run(
        credentials.password_hash, credentials.password_salt, credentials.password_version,
        loginAt, loginAt, user.id,
      );
    } else {
      db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL,
        last_login_at = ?, updated_at = ? WHERE id = ?`).run(loginAt, loginAt, user.id);
    }
    audit(db, user.id, 'login_succeeded', true, 'ok', 'تم تسجيل الدخول بنجاح', { username, role: user.role });
    return publicAuthResult(db, { ...user, last_login_at: loginAt }, now);
  });
  if (result.failure) throw genericError();
  return result;
}

export function refreshSession(db, token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) {
    throw new AppError('INVALID_REFRESH_TOKEN', 'انتهت جلسة الدخول؛ يرجى تسجيل الدخول مجدداً');
  }
  const tokenHash = hashRefreshToken(token);
  const result = withTransaction(db, () => {
    const old = db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(tokenHash);
    if (!old) {
      audit(db, null, 'refresh_failed', false, 'INVALID_REFRESH_TOKEN', 'فشلت محاولة تجديد جلسة الدخول');
      return { failure: 'invalid' };
    }
    if (old.revoked_at) {
      db.prepare(`UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?)
        WHERE family_id = ?`).run(nowIso(), old.family_id);
      audit(db, old.user_id, 'refresh_reuse_detected', false, 'REFRESH_TOKEN_REUSED', 'تم إبطال الجلسة بعد اكتشاف إعادة استخدام رمز قديم');
      return { failure: 'reused' };
    }
    if (Date.parse(old.expires_at) <= Date.now()) {
      db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(nowIso(), old.id);
      audit(db, old.user_id, 'refresh_expired', false, 'REFRESH_TOKEN_EXPIRED', 'انتهت صلاحية جلسة الدخول');
      return { failure: 'expired' };
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(old.user_id);
    if (!user || !user.is_active) {
      db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ?').run(nowIso(), old.family_id);
      audit(db, old.user_id, 'refresh_inactive_user', false, 'INVALID_REFRESH_TOKEN', 'تعذّر تجديد جلسة حساب غير نشط');
      return { failure: 'inactive' };
    }
    db.prepare('UPDATE refresh_tokens SET revoked_at = ?, last_used_at = ? WHERE id = ?')
      .run(nowIso(), nowIso(), old.id);
    const result = publicAuthResult(db, user);
    const newHash = hashRefreshToken(result.refresh_token);
    db.prepare('UPDATE refresh_tokens SET family_id = ? WHERE token_hash = ?').run(old.family_id, newHash);
    audit(db, user.id, 'session_refreshed', true, 'ok', 'تم تجديد جلسة الدخول');
    return result;
  });
  if (result.failure) {
    throw new AppError('INVALID_REFRESH_TOKEN', result.failure === 'inactive'
      ? 'الحساب غير نشط؛ يرجى التواصل مع مالك النظام'
      : 'انتهت جلسة الدخول أو تم إبطالها؛ يرجى تسجيل الدخول مجدداً');
  }
  return result;
}

export function logout(db, token) {
  if (typeof token !== 'string' || !token) return { logged_out: true };
  return withTransaction(db, () => {
    const result = db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .run(nowIso(), hashRefreshToken(token));
    const row = db.prepare('SELECT user_id FROM refresh_tokens WHERE token_hash = ?').get(hashRefreshToken(token));
    if (row) {
      db.prepare('UPDATE users SET auth_version = auth_version + 1, updated_at = ? WHERE id = ?').run(nowIso(), row.user_id);
      audit(db, row.user_id, 'logout', true, 'ok', 'تم تسجيل الخروج');
    }
    return { logged_out: true, revoked: Number(result.changes) > 0 };
  });
}

export function authenticate(db, accessToken) {
  const claims = verifyAccessToken(accessToken);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(claims.userId);
  if (!user || !user.is_active || Number(user.auth_version || 0) !== claims.version) {
    throw new AppError('AUTH_REQUIRED', 'الحساب غير نشط أو انتهت جلسة الدخول؛ يرجى تسجيل الدخول مجدداً');
  }
  return safeUser(user);
}

export function recordAuthorizationDenied(db, user, command) {
  audit(db, user?.id ?? null, 'authorization_denied', false, 'PERMISSION_DENIED',
    'تم رفض العملية لعدم امتلاك الصلاحية المطلوبة', { command });
}

export function listUsers(db) {
  return db.prepare(`SELECT id, username, display_name, role, is_active, last_login_at
    FROM users ORDER BY id`).all().map(safeUser);
}

export function createUser(db, data, actorId = null) {
  const username = normalizeUsername(data?.username);
  const displayName = typeof data?.display_name === 'string' ? data.display_name.trim() : '';
  const role = data?.role;
  if (!ROLES.has(role)) throw new AppError('INVALID_ROLE', 'الدور المحدد غير صالح');
  if (!displayName || displayName.length > 100) throw new AppError('INVALID_DISPLAY_NAME', 'يرجى إدخال اسم ظاهر صالح لا يتجاوز 100 حرف');
  const credentials = hashPassword(data?.password);
  return withTransaction(db, () => {
    try {
      const result = db.prepare(`INSERT INTO users
        (username, display_name, password_hash, password_salt, password_version, role, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 1)`)
        .run(username, displayName, credentials.password_hash, credentials.password_salt, credentials.password_version, role);
      const user = db.prepare('SELECT id, username, display_name, role, is_active, last_login_at FROM users WHERE id = ?')
        .get(Number(result.lastInsertRowid));
      audit(db, actorId, 'user_created', true, 'ok', 'تم إنشاء حساب مستخدم',
        { target_user_id: user.id, username, role });
      return safeUser(user);
    } catch (error) {
      if (String(error?.message).includes('UNIQUE')) throw new AppError('USERNAME_EXISTS', 'اسم المستخدم مستخدم مسبقاً');
      throw error;
    }
  });
}

export function updateUser(db, data, actorId = null) {
  const id = Number(data?.id);
  const displayName = typeof data?.display_name === 'string' ? data.display_name.trim() : '';
  const role = data?.role;
  const isActive = data?.is_active === true;
  if (!Number.isInteger(id) || id < 1 || !ROLES.has(role) || !displayName || displayName.length > 100) {
    throw new AppError('INVALID_USER', 'بيانات المستخدم غير صالحة');
  }
  return withTransaction(db, () => {
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) throw new AppError('USER_NOT_FOUND', 'المستخدم غير موجود');
    const removesOwner = existing.role === ROLE.OWNER && existing.is_active && (role !== ROLE.OWNER || !isActive);
    if (removesOwner) {
      const owners = Number(db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner' AND is_active = 1").get().count);
      if (owners <= 1) throw new AppError('LAST_ACTIVE_OWNER', 'لا يمكن إيقاف أو تغيير دور آخر مالك نشط في النظام');
    }
    const securityChanged = !isActive || role !== existing.role;
    db.prepare(`UPDATE users SET display_name = ?, role = ?, is_active = ?,
      auth_version = auth_version + ?, updated_at = ? WHERE id = ?`)
      .run(displayName, role, isActive ? 1 : 0, securityChanged ? 1 : 0, nowIso(), id);
    if (securityChanged) {
      db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), id);
    }
    audit(db, actorId, 'user_updated', true, 'ok', 'تم تحديث بيانات المستخدم', { target_user_id: id, role });
    return safeUser(db.prepare('SELECT id, username, display_name, role, is_active, last_login_at FROM users WHERE id = ?').get(id));
  });
}

export function changePassword(db, userId, data) {
  const id = Number(userId);
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row || !verifyPassword(data?.current_password, row.password_salt, row.password_hash, row.password_version)) {
    throw new AppError('CURRENT_PASSWORD_INVALID', 'كلمة المرور الحالية غير صحيحة');
  }
  const credentials = hashPassword(data?.new_password);
  return withTransaction(db, () => {
    db.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_version = ?,
      auth_version = auth_version + 1, updated_at = ? WHERE id = ?`)
      .run(credentials.password_hash, credentials.password_salt, credentials.password_version, nowIso(), id);
    db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), id);
    audit(db, id, 'password_changed', true, 'ok', 'تم تغيير كلمة المرور');
    return { changed: true };
  });
}

function preserveAuthAuditActorSnapshot(db, user) {
  const rows = db.prepare('SELECT id, metadata_json FROM auth_audit_log WHERE user_id = ?').all(user.id);
  const update = db.prepare('UPDATE auth_audit_log SET metadata_json = ? WHERE id = ?');
  for (const row of rows) {
    let metadata = {};
    try { metadata = JSON.parse(row.metadata_json || '{}') || {}; } catch { /* ignore malformed metadata */ }
    if (typeof metadata.actor_username !== 'string' || !metadata.actor_username) {
      metadata.actor_username = user.username;
    }
    if (typeof metadata.actor_display_name !== 'string' || !metadata.actor_display_name) {
      metadata.actor_display_name = user.display_name;
    }
    update.run(JSON.stringify(metadata), row.id);
  }
}

export function deleteUser(db, userId, actorId = null) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id < 1) {
    throw new AppError('INVALID_USER', 'بيانات المستخدم غير صالحة');
  }
  return withTransaction(db, () => {
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) throw new AppError('USER_NOT_FOUND', 'المستخدم غير موجود');
    if (actorId != null && Number(actorId) === id) {
      throw new AppError('SELF_DELETE_FORBIDDEN', 'لا يمكنك حذف حسابك الحالي');
    }
    if (existing.role === ROLE.OWNER) {
      const activeOwners = Number(db.prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'owner' AND is_active = 1",
      ).get().count);
      const ownersAfter = activeOwners - (existing.is_active ? 1 : 0);
      if (ownersAfter < 1) {
        throw new AppError('LAST_ACTIVE_OWNER', 'لا يمكن حذف آخر مالك نشط في النظام');
      }
    }
    // auth_audit_log.user_id becomes NULL via ON DELETE SET NULL; keep the
    // acting username/display name in metadata so history stays readable.
    preserveAuthAuditActorSnapshot(db, existing);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    audit(db, actorId, 'user_deleted', true, 'ok', 'تم حذف المستخدم', {
      target_user_id: id,
      username: existing.username,
      role: existing.role,
    });
    return { deleted: true, id };
  });
}

export function revokeUserSessions(db, userId, actorId = null) {
  const id = Number(userId);
  return withTransaction(db, () => {
    if (!db.prepare('SELECT id FROM users WHERE id = ?').get(id)) throw new AppError('USER_NOT_FOUND', 'المستخدم غير موجود');
    const result = db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(nowIso(), id);
    db.prepare('UPDATE users SET auth_version = auth_version + 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
    audit(db, actorId, 'sessions_revoked', true, 'ok', 'تم إنهاء جلسات المستخدم', { target_user_id: id });
    return { revoked: Number(result.changes) };
  });
}

export function invalidateAllSessions(db) {
  return withTransaction(db, () => {
    db.prepare('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?)').run(nowIso());
    db.prepare('UPDATE users SET auth_version = auth_version + 1, updated_at = ?').run(nowIso());
    return { invalidated: true };
  });
}

export function clearAuthAudit(db) {
  return withTransaction(db, () => {
    const info = db.prepare('DELETE FROM auth_audit_log').run();
    return { deleted: Number(info.changes ?? 0) };
  });
}

export function listAuthAudit(db, { limit = 200, event_type = null } = {}) {
  const safeLimit = Math.min(1000, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 200));
  const select = `SELECT a.*, u.username AS actor_username, u.display_name AS actor_display_name
    FROM auth_audit_log a LEFT JOIN users u ON u.id = a.user_id`;
  const rows = event_type
    ? db.prepare(`${select} WHERE a.event_type = ? ORDER BY a.occurred_at DESC, a.id DESC LIMIT ?`)
      .all(String(event_type), safeLimit)
    : db.prepare(`${select} ORDER BY a.occurred_at DESC, a.id DESC LIMIT ?`).all(safeLimit);
  return rows.map((row) => {
    let metadata = {};
    try { metadata = JSON.parse(row.metadata_json || '{}') || {}; } catch { /* ignore malformed metadata */ }
    const username = row.actor_username
      || (typeof metadata.actor_username === 'string' ? metadata.actor_username : null)
      || (typeof metadata.username === 'string' ? metadata.username : null);
    const displayName = row.actor_display_name
      || (typeof metadata.actor_display_name === 'string' ? metadata.actor_display_name : null);
    return {
      ...row,
      username,
      display_name: displayName,
    };
  });
}

export function currentUserFromToken(db, accessToken) {
  return authenticate(db, accessToken);
}
