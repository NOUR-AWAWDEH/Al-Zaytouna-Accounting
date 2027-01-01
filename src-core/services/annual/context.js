import { resolveFiscalYearRange } from '../fiscal-years.js';
import { AppError } from '../../errors.js';

export const sum = (rows, key) => rows.reduce((acc, row) => acc + Number(row?.[key] ?? 0), 0);

export function dayBefore(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function nextDay(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Last calendar day of the YYYY-MM month, clipped to maxDate when provided. */
export function monthEnd(ym, maxDate = null) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  const end = d.toISOString().slice(0, 10);
  return maxDate && end > maxDate ? maxDate : end;
}

/** Lists each YYYY-MM month touched by [from, to]. */
export function monthsInRange(from, to) {
  const months = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const endYm = to.slice(0, 7);
  while (true) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    months.push(ym);
    if (ym >= endYm) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return months;
}

/**
 * Resolves the fiscal-year reporting context for every annual report. The
 * fiscal year may be passed explicitly (fiscal_year/year) or defaults to the
 * current calendar year. No records are created or modified here.
 */
export function resolveAnnualContext(db, options = {}) {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const rawYear = options.fiscal_year ?? options.fiscalYear ?? options.year;
  const isEmpty = rawYear === undefined || rawYear === null || rawYear === '';
  const year = isEmpty ? Number(today.slice(0, 4)) : Number(rawYear);
  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    throw new AppError('INVALID_FISCAL_YEAR', 'السنة المالية غير صالحة');
  }
  let range;
  try {
    range = resolveFiscalYearRange(db, year);
  } catch (error) {
    if (error instanceof AppError && error.code === 'FISCAL_YEAR_NOT_FOUND') {
      throw new AppError('FISCAL_YEAR_NOT_FOUND', `السنة المالية ${year} غير معرفة أو تسبق تاريخ بداية المحاسبة`);
    }
    throw error;
  }
  const row = db.prepare('SELECT * FROM fiscal_years WHERE year = ?').get(year) ?? null;
  const status = row?.status ?? range.status ?? 'open';
  const todayYear = Number(today.slice(0, 4));
  return {
    today,
    year,
    year_start: range.year_start,
    year_end: range.year_end,
    period: { from: range.year_start, to: range.year_end },
    status,
    is_closed: status === 'closed',
    is_partial: range.year_start > `${year}-01-01`,
    is_current: year === todayYear,
    is_future: year > todayYear,
    row,
    currency: 'ILS',
    currency_ar: 'الشيكل (₪)',
  };
}

export function reportWarnings(ctx, extra = []) {
  const list = [];
  if (ctx.is_future) list.push('السنة المالية المختارة لم تبدأ بعد؛ الأرقام المعروضة صفرية أو غير مكتملة.');
  if (!ctx.is_future && ctx.is_partial) {
    list.push('هذه سنة مالية جزئية (تبدأ من تاريخ بداية المحاسبة)؛ لا تُقارن بسنة كاملة ولا تُحسب نسب سنوية دون تحذير.');
  }
  if (!ctx.is_future && !ctx.is_closed) {
    list.push('السنة المالية ما زالت مفتوحة؛ النتائج أولية وقابلة للتغيير حتى الإقفال.');
  }
  for (const item of extra) {
    if (item && !list.includes(item)) list.push(item);
  }
  return list;
}

export function periodStatusAr(ctx) {
  const parts = [ctx.is_closed ? 'مغلقة' : 'مفتوحة'];
  if (ctx.is_partial) parts.push('فترة جزئية');
  if (!ctx.is_closed) parts.push('أولي');
  return parts.join(' — ');
}

/**
 * Standard annual report envelope. `columns`/`rows` mirror the first section so
 * consumers that only understand flat reports still have a usable view.
 */
export function buildAnnualReport(ctx, key, title, {
  sections = [],
  kpis = [],
  warnings = [],
  notes_ar = '',
  totals = {},
  ratios = null,
  auxiliary_proxy = null,
  extra = {},
} = {}) {
  const allWarnings = reportWarnings(ctx, warnings);
  const first = sections[0] ?? { columns: [], rows: [] };
  return {
    key,
    title_ar: title,
    fiscal_year: ctx.year,
    period: { from: ctx.year_start, to: ctx.year_end },
    status: ctx.status,
    status_ar: ctx.is_closed ? 'السنة المالية مغلقة' : 'السنة المالية مفتوحة',
    period_status_ar: periodStatusAr(ctx),
    is_partial: ctx.is_partial,
    is_closed: ctx.is_closed,
    currency: ctx.currency,
    generated_at: new Date().toISOString(),
    notes_ar,
    warnings: allWarnings,
    kpis,
    sections,
    totals,
    columns: first.columns ?? [],
    rows: first.rows ?? [],
    ...(ratios ? { ratios } : {}),
    ...(auxiliary_proxy ? { auxiliary_proxy } : {}),
    ...extra,
  };
}

export function section(key, title_ar, columns, rows, { totals = null, notes_ar = '', chart = null } = {}) {
  return {
    key,
    title_ar,
    columns,
    rows,
    totals,
    notes_ar,
    ...(chart ? { chart } : {}),
  };
}

export const COL = Object.freeze({
  date: (label = 'التاريخ') => ({ key: 'date', label, kind: 'date' }),
  code: (label = 'رقم الحساب') => ({ key: 'code', label, kind: 'text' }),
  description: (label = 'البيان') => ({ key: 'description', label, kind: 'text' }),
});

export function kpi(key, label, value, kind = 'money') {
  return { key, label, value, kind };
}
