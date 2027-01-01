import { ar } from '../i18n/ar.js';

// `-u-nu-latn` keeps Arabic locale/currency formatting but uses Western digits (0-9)
// instead of Arabic-Indic digits (٠-٩).
const NUMBER_LOCALE = 'ar-IL-u-nu-latn';

// Prices are whole or half shekels: hide trailing zeros and cap at 1 decimal.
const moneyFormatter = new Intl.NumberFormat(NUMBER_LOCALE, {
  style: 'currency',
  currency: 'ILS',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

const numberFormatters = new Map();
function getNumberFormatter(maxDigits) {
  if (!numberFormatters.has(maxDigits)) {
    numberFormatters.set(maxDigits, new Intl.NumberFormat(NUMBER_LOCALE, {
      minimumFractionDigits: 0,
      maximumFractionDigits: maxDigits,
    }));
  }
  return numberFormatters.get(maxDigits);
}

const dateFormatter = new Intl.DateTimeFormat(NUMBER_LOCALE, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  calendar: 'gregory',
});

const monthFormatter = new Intl.DateTimeFormat(NUMBER_LOCALE, {
  year: 'numeric',
  month: 'long',
  calendar: 'gregory',
});

const fullDateFormatter = new Intl.DateTimeFormat(NUMBER_LOCALE, {
  weekday: 'long',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  calendar: 'gregory',
});

// Intl inserts invisible RLM/LRM marks inside Arabic-locale output; those marks
// scramble dates and amounts when isolated with direction: ltr. Strip them so
// displayed, copied, and printed text stays clean and predictable.
function stripBidi(text) {
  return String(text).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

/** Formats integer agorots as Israeli New Shekel (1 NIS = 100 agorots). */
export function formatMoney(agorots) {
  if (agorots === null || agorots === undefined || agorots === '') return '—';
  const num = Number(agorots);
  if (!Number.isFinite(num)) return '—';
  return stripBidi(moneyFormatter.format(num / 100));
}

export function formatNumber(value, maxDigits = 2) {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return getNumberFormatter(maxDigits).format(num);
}

const EASTERN_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function toAsciiDigits(input) {
  return String(input ?? '')
    .replace(/[٠-٩]/g, (ch) => String(EASTERN_DIGITS.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String(PERSIAN_DIGITS.indexOf(ch)));
}

/** Normalizes Arabic-Indic digits and decimal separators to ASCII for parsing. */
export function normalizeNumericString(input) {
  return toAsciiDigits(input)
    .replace(/٫/g, '.')
    .replace(/,/g, '.')
    .replace(/₪/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Keeps only digits and at most one decimal separator while typing or pasting.
 * Arabic-Indic/Persian digits and Arabic decimal separators are converted to
 * ASCII. `maxDecimals` truncates extra fractional digits (null = unlimited).
 */
export function sanitizeDecimalInput(input, { maxDecimals = null } = {}) {
  let normalized = toAsciiDigits(input)
    .replace(/٫/g, '.')
    .replace(/\s+/g, '')
    .replace(/[^\d.,]/g, '');

  // Decide what commas mean before stripping separators:
  // - with a dot present, commas are thousands separators ("1,234.5")
  // - repeated commas are thousands separators ("1,234,567")
  // - a grouped value with no decimal room (e.g. money max 1 decimal) is thousands
  // - otherwise a single comma is accepted as a decimal separator ("12,5")
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.replace(/,/g, '');
  } else if (normalized.includes(',')) {
    const grouped = /^\d{1,3}(,\d{3})+$/.test(normalized);
    const hasRoomFor3Decimals = maxDecimals === null || maxDecimals >= 3;
    const isThousands = grouped && !hasRoomFor3Decimals;
    normalized = isThousands || normalized.includes(',', normalized.indexOf(',') + 1)
      ? normalized.replace(/,/g, '')
      : normalized.replace(/,/g, '.');
  }
  normalized = normalized.replace(/[^\d.]/g, '');
  if (!normalized) return '';

  const firstDot = normalized.indexOf('.');
  if (firstDot === -1) return normalized;

  const intPart = normalized.slice(0, firstDot).replace(/\./g, '');
  let fracPart = normalized.slice(firstDot + 1).replace(/\./g, '');
  if (maxDecimals !== null) {
    fracPart = fracPart.slice(0, Math.max(0, maxDecimals));
  }
  if (maxDecimals === 0) return intPart;
  return `${intPart || '0'}.${fracPart}`;
}

/** Converts a NIS input value (string or number) into integer agorots; NaN when invalid. */
export function nisToAgorots(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 100) : NaN;
  }
  const normalized = normalizeNumericString(value);
  if (!normalized || !/^\d+(\.\d+)?$/.test(normalized)) return NaN;
  return Math.round(Number(normalized) * 100);
}

export const parseNisToAgorots = nisToAgorots;

/** Converts integer agorots to a clean NIS string suitable for prefilling inputs. */
export function agorotsToNisInput(agorots) {
  if (agorots === null || agorots === undefined || agorots === '') return '';
  const num = Number(agorots);
  if (!Number.isFinite(num)) return '';
  return String(Number((num / 100).toFixed(2)));
}

function parseIsoParts(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  return { y, m, d };
}

export function formatDate(iso) {
  if (!iso) return '—';
  if (/^\d{4}-\d{2}$/.test(String(iso))) return formatMonth(iso);
  const parts = parseIsoParts(iso);
  if (!parts) return String(iso);
  return stripBidi(dateFormatter.format(new Date(parts.y, parts.m - 1, parts.d)));
}

export function formatMonth(ym) {
  if (!ym) return '—';
  const parts = parseIsoParts(`${String(ym).slice(0, 7)}-01`);
  if (!parts) return String(ym);
  return stripBidi(monthFormatter.format(new Date(parts.y, parts.m - 1, 1)));
}

export function formatFullDate(iso) {
  const parts = parseIsoParts(iso);
  if (!parts) return '—';
  return stripBidi(fullDateFormatter.format(new Date(parts.y, parts.m - 1, parts.d)));
}

function toLocalIso(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayIso() {
  return toLocalIso(new Date());
}

// Reference date for "today / this month / this year" filters and summary cards.
// When accounting_start_date is still in the future relative to the device clock
// (e.g. a future start date before it begins), presets anchor to the start date so
// default-dated entries fall inside the default filter ranges.
let presetReferenceOverride = null;

export function setPresetReferenceDate(iso) {
  presetReferenceOverride = iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

export function effectiveTodayIso() {
  const realToday = todayIso();
  return presetReferenceOverride && presetReferenceOverride > realToday ? presetReferenceOverride : realToday;
}

/** Returns a date filter object widened (if needed) so dateIso stays visible after saving. */
export function ensureDateInRange(rangeObj, dateIso) {
  if (!dateIso) return rangeObj;
  const from = rangeObj?.from || '';
  const to = rangeObj?.to || '';
  if ((!from || dateIso >= from) && (!to || dateIso <= to)) return rangeObj;
  return {
    preset: 'custom',
    from: from && from < dateIso ? from : dateIso,
    to: to && to > dateIso ? to : dateIso,
  };
}

export function addDaysIso(iso, delta) {
  const parts = parseIsoParts(iso);
  if (!parts) return todayIso();
  const d = new Date(parts.y, parts.m - 1, parts.d);
  d.setDate(d.getDate() + delta);
  return toLocalIso(d);
}

export function monthStartIso(iso = todayIso()) {
  return `${String(iso).slice(0, 7)}-01`;
}

export function yearStartIso(iso = todayIso()) {
  return `${String(iso).slice(0, 4)}-01-01`;
}

/** Client-side preset range resolution for filter controls (display filtering only). */
export function resolvePresetRange(preset = 'month', customFrom = null, customTo = null) {
  const today = effectiveTodayIso();
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'week': {
      const [y, m, d] = today.split('-').map(Number);
      const date = new Date(y, m - 1, d);
      date.setDate(date.getDate() - date.getDay()); // Sunday start
      return { from: toLocalIso(date), to: today };
    }
    case 'month':
      return { from: monthStartIso(today), to: today };
    case 'year':
      return { from: yearStartIso(today), to: today };
    case 'custom':
      return { from: customFrom || monthStartIso(today), to: customTo || today };
    default:
      return { from: monthStartIso(today), to: today };
  }
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${formatNumber(n, 0)} بايت`;
  if (n < 1024 * 1024) return `${formatNumber(n / 1024, 1)} كيلوبايت`;
  return `${formatNumber(n / (1024 * 1024), 2)} ميجابايت`;
}

export function labelOf(map, key, fallback = '—') {
  if (key === null || key === undefined || key === '') return fallback;
  return map[key] ?? fallback;
}

export function paymentMethodLabel(key) {
  return labelOf(ar.paymentMethods, key, '—');
}

export function referenceTypeLabel(key) {
  return labelOf(ar.referenceTypes, key, 'قيد محاسبي');
}

/** Downloads a UTF-8 BOM CSV so spreadsheet apps open Arabic text properly. */
export function downloadCsv(filename, csvBody) {
  const content = String(csvBody).startsWith('\uFEFF') ? csvBody : `\uFEFF${csvBody}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
