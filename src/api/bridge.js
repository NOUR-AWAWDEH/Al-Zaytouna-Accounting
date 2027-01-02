// Unified API bridge: Tauri IPC in the desktop app, local HTTP bridge in Vite dev mode.
// All financial logic stays in src-core; this module only transports commands and payloads.

import { invoke as tauriCoreInvoke } from '@tauri-apps/api/core';
import { authState, clearAuthState, setAuthState } from '../auth/state.js';
import { createSessionStore } from '../auth/sessionStore.js';

const DEV_BRIDGE_BASE = 'http://127.0.0.1:47821';
const DEV_BRIDGE_URL = `${DEV_BRIDGE_BASE}/api`;
const PROXY_BRIDGE_URL = '/api';
let refreshingSession = null;

// Development-only session persistence: the local dev bridge keeps the refresh
// token in its process memory, so a browser page reload keeps the session
// while the bridge is running. Restarting the bridge signs the user out.
// Nothing is stored in LocalStorage/sessionStorage. Requests go to the Vite
// origin (relative paths) so the Vite proxy can inject the bridge's per-run
// secret server-side; direct cross-origin calls to the bridge are rejected.
async function devSessionRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await response.json();
  if (!response.ok || body?.ok === false) throw new Error('dev-session unavailable');
  return body;
}

const sessionStore = createSessionStore({
  read: async () => {
    if (isTauri()) {
      try { return await tauriInvoke('auth_refresh_token_get'); } catch { return null; }
    }
    try {
      const body = await devSessionRequest('/dev-session/token');
      return typeof body.token === 'string' && body.token ? body.token : null;
    } catch {
      return null;
    }
  },
  write: async (token) => {
    if (isTauri()) return tauriInvoke('auth_refresh_token_set', { token });
    try {
      await devSessionRequest('/dev-session/token', {
        method: 'POST',
        body: JSON.stringify({ token: token || '' }),
      });
    } catch { /* bridge unavailable: session simply won't survive reload */ }
  },
  clear: async () => {
    if (isTauri()) {
      try { await tauriInvoke('auth_refresh_token_clear'); } catch { /* clear memory even if storage is unavailable */ }
    }
    try {
      await devSessionRequest('/dev-session/clear', { method: 'POST', body: '{}' });
    } catch { /* bridge unavailable: nothing to clear */ }
  },
});

export function isTauri() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.__TAURI_INTERNALS__ ||
      window.__TAURI__?.core?.invoke ||
      globalThis.isTauri,
  );
}

function tauriInvoke(cmd, args = {}) {
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__?.invoke) {
    return tauriCoreInvoke(cmd, args);
  }
  if (typeof window !== 'undefined' && window.__TAURI__?.core?.invoke) {
    return window.__TAURI__.core.invoke(cmd, args);
  }
  return Promise.reject(new Error('قناة الاتصال المباشر مع التطبيق المكتبي غير متاحة'));
}

function extractMessageAr(errorLike) {
  if (!errorLike) return 'حدث خطأ غير متوقع أثناء تنفيذ العملية';
  if (typeof errorLike === 'string') return errorLike;
  return errorLike.message_ar || errorLike.message || 'حدث خطأ غير متوقع أثناء تنفيذ العملية';
}

function unwrapResponse(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('تعذّر قراءة استجابة النظام بشكل صحيح');
    }
  }
  if (parsed && typeof parsed === 'object' && 'ok' in parsed) {
    if (parsed.ok) return parsed.data;
    const err = new Error(extractMessageAr(parsed.error));
    err.code = parsed.error?.code || 'UNKNOWN_ERROR';
    err.isApiError = true;
    throw err;
  }
  return parsed;
}

async function invokeTauri(command, payload, accessToken = '') {
  const raw = await tauriInvoke('db_call', {
    payload: JSON.stringify({
      command,
      payload,
      ...(accessToken ? { auth: { access_token: accessToken } } : {}),
    }),
  });
  return unwrapResponse(raw);
}

async function postHttp(url, command, payload, accessToken = '') {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command,
        payload,
        ...(accessToken ? { auth: { access_token: accessToken } } : {}),
      }),
    });
  } catch {
    const netErr = new Error('تعذّر الوصول إلى خدمة قاعدة البيانات المحلية');
    netErr.isNetworkError = true;
    throw netErr;
  }

  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Non-JSON response (e.g. Vite proxy 500 page when bridge is offline).
    const parseErr = new Error('استجابة غير صالحة من خدمة قاعدة البيانات');
    parseErr.isNetworkError = true;
    throw parseErr;
  }
  if (body && typeof body === 'object' && 'ok' in body) {
    return unwrapResponse(body);
  }
  if (!response.ok) {
    const httpErr = new Error('تعذّر الاتصال بخدمة قاعدة البيانات المحلية');
    httpErr.isNetworkError = true;
    throw httpErr;
  }
  return unwrapResponse(body);
}

/**
 * Executes an accounting command through Tauri IPC or the local dev bridge.
 * Resolves with `data` on success; throws Error(message_ar) on failure.
 */
function publicAuthData(data) {
  const { access_token, refresh_token, ...visible } = data || {};
  setAuthState({ access_token, user: visible.user, permissions: visible.permissions });
  return visible;
}

async function transport(command, payload, accessToken = '') {
  if (isTauri()) {
    try {
      return await invokeTauri(command, payload, accessToken);
    } catch (err) {
      if (err?.isApiError) throw err;
      const wrapped = new Error(extractMessageAr(err));
      wrapped.isNetworkError = Boolean(err?.isNetworkError);
      throw wrapped;
    }
  }

  try {
    return await postHttp(PROXY_BRIDGE_URL, command, payload, accessToken);
  } catch (err) {
    // Fallback to direct bridge URL only for transport/proxy failures — never for business errors.
    if (err?.isNetworkError) {
      try {
        return await postHttp(DEV_BRIDGE_URL, command, payload, accessToken);
      } catch (directErr) {
        if (directErr?.isApiError) throw directErr;
        throw new Error('تعذّر الاتصال بقاعدة البيانات المحلية. تأكد من تشغيل خدمة النظام المحلية.');
      }
    }
    throw err;
  }
}

async function refreshStoredSession() {
  if (refreshingSession) return refreshingSession;
  refreshingSession = (async () => {
    const token = await sessionStore.read();
    if (!token) {
      clearAuthState();
      return false;
    }
    try {
      const data = await transport('auth_refresh', { refresh_token: token });
      await sessionStore.write(data.refresh_token);
      publicAuthData(data);
      return true;
    } catch {
      await sessionStore.clear();
      clearAuthState();
      return false;
    } finally {
      refreshingSession = null;
    }
  })();
  return refreshingSession;
}

/** Restores a desktop session from OS-protected storage (dev bridge is memory-only). */
export async function restoreSession() {
  return refreshStoredSession();
}

// Idempotency keys are scoped to one user intent (one form entry), NOT to
// one call(): each creation form creates an intent when it opens and sends
// `intent.withKey(payload)` on every submit attempt. Double clicks, the
// AUTH_REQUIRED retry inside call(), and a manual retry after a lost/timed-out
// response therefore all reuse the same key with the same payload snapshot,
// so the core returns the original record instead of creating a duplicate.
// The key is replaced only after a confirmed success (form reset) or when the
// user discards the entry / starts a new one (intent.rotate()).
//
// Editing the form after a failed save keeps the same key deliberately:
// - if the first attempt definitively failed, nothing was stored server-side,
//   so the edited payload proceeds under the same key (no conflict possible);
// - if the first attempt actually succeeded but its response was lost, the
//   edited payload is rejected with IDEMPOTENCY_KEY_CONFLICT and nothing new
//   is created. Forms treat that code as "already saved": they refresh the
//   list, reset the form (new key for the next entry) and never auto-resend
//   the edited payload under a fresh key, because resending it as a second
//   record must remain an explicit new entry by the user.
export function newIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 14)}-${Math.random().toString(36).slice(2, 14)}`;
}

export function createFormIntent() {
  let current = newIdempotencyKey();
  return {
    get key() { return current; },
    rotate() { current = newIdempotencyKey(); return current; },
    withKey(payload = {}) { return { ...payload, idempotency_key: current }; },
  };
}

export async function call(command, payload = {}) {
  const authCommands = new Set([
    'auth_setup_status', 'auth_create_initial_owner', 'auth_login', 'auth_refresh', 'auth_logout',
  ]);
  let requestPayload = payload || {};
  if (command === 'auth_logout') {
    requestPayload = { ...requestPayload, refresh_token: requestPayload.refresh_token || await sessionStore.read() };
  }
  try {
    const result = await transport(command, requestPayload, authCommands.has(command) ? '' : authState.accessToken);
    if (['auth_create_initial_owner', 'auth_login', 'auth_refresh'].includes(command)) {
      await sessionStore.write(result.refresh_token);
      return publicAuthData(result);
    }
    if (command === 'auth_logout') {
      await sessionStore.clear();
      clearAuthState();
    }
    if (command === 'change_password') {
      await sessionStore.clear();
      clearAuthState();
    }
    return result;
  } catch (error) {
    if (error?.code === 'AUTH_REQUIRED' && authState.accessToken && !authCommands.has(command)) {
      const refreshed = await refreshStoredSession();
      if (refreshed) {
        return transport(command, requestPayload, authState.accessToken);
      }
    }
    throw error;
  }
}

/**
 * Registers/removes the Windows Task Scheduler daily-backup job in Tauri.
 * Returns true when the scheduler was updated, false outside the desktop
 * app (browser preview has no Task Scheduler access; the setting is still
 * saved in the database and the startup catch-up applies there).
 */
export async function setAutoBackupSchedule(enabled) {
  if (!isTauri()) return false;
  await tauriInvoke('set_auto_backup_schedule', { enabled: Boolean(enabled) });
  return true;
}

/** Opens native save/open file dialog in Tauri; returns selected path or null. */
export async function pickFilePath(mode = 'open', suggestedName = '') {
  if (!isTauri()) return null;
  const command = mode === 'save' ? 'pick_save_path' : 'pick_open_path';
  const args = mode === 'save' && suggestedName ? { defaultName: suggestedName } : {};
  try {
    const result = await tauriInvoke(command, args);
    if (typeof result === 'string' && result.trim()) return result;
    if (result && typeof result === 'object' && result.path) return String(result.path);
    return null;
  } catch {
    return null;
  }
}
