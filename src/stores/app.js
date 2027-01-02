import { reactive, computed } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { todayIso, setPresetReferenceDate } from '../utils/format.js';

function syncPresetAnchor() {
  setPresetReferenceDate(appState.settings?.accounting_start_date || null);
}

const MODULE_KEYS = new Set(ar.nav.map((item) => item.key));

function moduleFromHash() {
  const hash = String(window.location.hash || '').replace(/^#\/?/, '').trim();
  return MODULE_KEYS.has(hash) ? hash : 'dashboard';
}

export const appState = reactive({
  activeModule: moduleFromHash(),
  settings: {
    business_name: ar.app.defaultBusinessName,
    accounting_start_date: '2026-01-01',
    currency: 'ILS',
    software_name: ar.app.name,
  },
  settingsLoaded: false,
  connectionError: '',
  toasts: [],
  // Incremented after destructive full-database operations (e.g. backup restore)
  // so mounted views remount and re-read fresh state from SQLite.
  dataVersion: 0,
});

syncPresetAnchor();

export const startDate = computed(() => appState.settings.accounting_start_date || '2026-01-01');
export const businessName = computed(() => appState.settings.business_name || ar.app.defaultBusinessName);
/** Operating "today" respecting accounting start date (used for labels & daily summary cards). */
export const effectiveToday = computed(() => defaultEntryDate());

export function setActiveModule(key) {
  if (!MODULE_KEYS.has(key)) return;
  appState.activeModule = key;
  if (window.location.hash !== `#${key}`) {
    window.location.hash = key;
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function syncModuleFromHash() {
  appState.activeModule = moduleFromHash();
}

let toastCounter = 0;

export function dismissToast(id) {
  const idx = appState.toasts.findIndex((t) => t.id === id);
  if (idx !== -1) appState.toasts.splice(idx, 1);
}

export function pushToast(message, type = 'success', duration = 4500) {
  if (!message) return;
  const id = ++toastCounter;
  appState.toasts.push({ id, message: String(message), type });
  if (duration > 0) {
    setTimeout(() => dismissToast(id), duration);
  }
  return id;
}

export function notifySuccess(message) {
  return pushToast(message, 'success', 4500);
}

export function notifyInfo(message) {
  return pushToast(message, 'info', 5200);
}

export function notifyWarning(message) {
  return pushToast(message, 'warning', 6500);
}

/** True when the core detected a retry of an already-saved intent with a different payload. */
export function isIdempotencyConflict(err) {
  return err?.code === 'IDEMPOTENCY_KEY_CONFLICT';
}

export const IDEMPOTENCY_ALREADY_SAVED_MESSAGE = 'تم حفظ هذه العملية بالفعل من المحاولة السابقة (ربما ضاع تأكيد الحفظ). تم تحديث السجل؛ لا تُعد إدخالها. لتسجيل عملية جديدة ابدأ إدخالاً جديداً.';

export function notifyError(err) {
  const message = typeof err === 'string'
    ? err
    : (err?.message_ar || err?.message || ar.messages.unexpectedError);
  return pushToast(message, 'error', 8500);
}

export async function loadSettings() {
  try {
    // Public settings only: available to every authenticated role.
    const data = await call('get_public_settings');
    appState.settings = { ...appState.settings, ...data };
    appState.settingsLoaded = true;
    appState.connectionError = '';
    syncPresetAnchor();
    return appState.settings;
  } catch (err) {
    appState.connectionError = err?.message || ar.messages.connectionBanner;
    throw err;
  }
}

/** Loads the full owner-only settings (backup status, process log, etc.). */
export async function loadOwnerSettings() {
  try {
    const data = await call('get_settings');
    appState.settings = { ...appState.settings, ...data };
    appState.settingsLoaded = true;
    appState.connectionError = '';
    syncPresetAnchor();
    return appState.settings;
  } catch (err) {
    appState.connectionError = err?.message || ar.messages.connectionBanner;
    throw err;
  }
}

/** Default date for new financial entries, respecting the accounting start date. */
export function defaultEntryDate() {
  const today = todayIso();
  return today < startDate.value ? startDate.value : today;
}

/** Client-side guard shared by entry forms before sending an ISO date to the API. */
export function isDateValidForEntry(date) {
  return Boolean(date) && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= startDate.value;
}

/** Validates positive NIS amount and returns integer agorots (or NaN). */
export function positiveAmountAgorots(input, allowZero = false) {
  const cleaned = String(input ?? '').trim();
  if (!cleaned) return NaN;
  const normalized = cleaned
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .replace(/٫/g, '.')
    .replace(/,/g, '.');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return NaN;
  const agorots = Math.round(Number(normalized) * 100);
  if (allowZero ? agorots < 0 : agorots <= 0) return NaN;
  return agorots;
}
