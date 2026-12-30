// Unified API bridge: Tauri IPC in the desktop app, local HTTP bridge in Vite dev mode.
// All financial logic stays in src-core; this module only transports commands and payloads.

import { invoke as tauriCoreInvoke } from '@tauri-apps/api/core';

const DEV_BRIDGE_URL = 'http://127.0.0.1:47821/api';
const PROXY_BRIDGE_URL = '/api';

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

async function invokeTauri(command, payload) {
  const raw = await tauriInvoke('db_call', {
    payload: JSON.stringify({ command, payload }),
  });
  return unwrapResponse(raw);
}

async function postHttp(url, command, payload) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, payload }),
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
export async function call(command, payload = {}) {
  if (isTauri()) {
    try {
      return await invokeTauri(command, payload);
    } catch (err) {
      if (err?.isApiError) throw err;
      const wrapped = new Error(extractMessageAr(err));
      wrapped.isNetworkError = Boolean(err?.isNetworkError);
      throw wrapped;
    }
  }

  try {
    return await postHttp(PROXY_BRIDGE_URL, command, payload);
  } catch (err) {
    // Fallback to direct bridge URL only for transport/proxy failures — never for business errors.
    if (err?.isNetworkError) {
      try {
        return await postHttp(DEV_BRIDGE_URL, command, payload);
      } catch (directErr) {
        if (directErr?.isApiError) throw directErr;
        throw new Error('تعذّر الاتصال بقاعدة البيانات المحلية. تأكد من تشغيل خدمة النظام المحلية.');
      }
    }
    throw err;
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
