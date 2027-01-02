import { ar } from '../i18n/ar.js';
import {
  agorotsToNisInput,
  formatDate,
  formatMonth,
  formatMoney,
  formatNumber,
  labelOf,
  referenceTypeLabel,
} from './format.js';

// Report columns whose values are stored in integer agorots.
const MONEY_COLUMNS = new Set([
  'amount', 'cash', 'credit', 'outstanding', 'amount_paid', 'opening_balance',
  'cash_receipts', 'cash_payments', 'withdrawals', 'expected', 'actual', 'difference',
  'average_cost', 'cash_in', 'cash_out', 'balance', 'debit', 'credit', 'closing_balance',
  'estimated_amount',
]);

export function isReportMoneyColumn(key) {
  return MONEY_COLUMNS.has(key);
}

/** Formats one annual-report cell according to its core-provided column kind. */
export function formatAnnualCell(column, value) {
  if (value === null || value === undefined || value === '') return '—';
  const kind = column?.kind || 'text';
  if (kind === 'money') return formatMoney(value);
  if (kind === 'percent') return `${formatNumber(value, 2)}%`;
  if (kind === 'number') return formatNumber(value, 3);
  if (kind === 'date') return formatDate(value);
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  if (typeof value === 'object') return '—';
  return String(value);
}

function annualCsvValue(column, value) {
  if (value === null || value === undefined) return '';
  const kind = column?.kind || 'text';
  if (kind === 'money') return agorotsToNisInput(value);
  if (kind === 'percent') return Number.isFinite(Number(value)) ? Number(value).toFixed(2) : '';
  if (kind === 'date') return String(value);
  if (typeof value === 'object') return '';
  return String(value);
}

/**
 * Builds a complete annual-package CSV body with every section, Arabic
 * headers, exact decimal NIS money values, warnings and ratio reasons.
 * The caller prepends the UTF-8 BOM when downloading (downloadCsv).
 */
export function buildAnnualReportCsv(report, businessName, rangeLabel) {
  const esc = (value) => csvEscape(value);
  const lines = [];
  lines.push([report.title_ar, businessName || '', rangeLabel || ''].map(esc).join(','));
  lines.push([ar.reports.fiscalYear, report.fiscal_year].map(esc).join(','));
  lines.push(['حالة السنة المالية', report.status_ar || ''].map(esc).join(','));
  lines.push(['حالة الفترة', report.period_status_ar || ''].map(esc).join(','));
  lines.push(['العملة', 'الشيكل (₪)'].map(esc).join(','));

  const warnings = report.warnings || [];
  if (warnings.length) {
    lines.push('');
    lines.push(esc('التحذيرات'));
    for (const warning of warnings) lines.push(esc(warning));
  }

  const kpis = report.kpis || [];
  if (kpis.length) {
    lines.push('');
    lines.push(esc('المؤشرات الرئيسية'));
    for (const item of kpis) {
      const value = item.kind === 'money'
        ? annualCsvValue({ kind: 'money' }, item.value)
        : String(item.value ?? '');
      lines.push([item.label, value].map(esc).join(','));
    }
  }

  for (const sec of report.sections || []) {
    lines.push('');
    lines.push(esc(sec.title_ar));
    const columns = sec.columns || [];
    lines.push(columns.map((c) => esc(c.label)).join(','));
    for (const row of sec.rows || []) {
      lines.push(columns.map((c) => esc(annualCsvValue(c, row[c.key]))).join(','));
    }
    if (sec.totals && typeof sec.totals === 'object') {
      const hasColumnTotals = columns.some((c) => Object.prototype.hasOwnProperty.call(sec.totals, c.key));
      if (hasColumnTotals) {
        lines.push(columns.map((c, idx) => {
          if (idx === 0) return esc('الإجمالي');
          if (!Object.prototype.hasOwnProperty.call(sec.totals, c.key)) return esc('');
          return esc(annualCsvValue(c, sec.totals[c.key]));
        }).join(','));
      }
    }
    if (sec.notes_ar) {
      lines.push(esc(`ملاحظة: ${sec.notes_ar}`));
    }
  }

  if (report.notes_ar) {
    lines.push('');
    lines.push(esc(report.notes_ar));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function isReportLtrColumn(reportKey, key) {
  if (MONEY_COLUMNS.has(key)) return true;
  return ['code', 'count', 'quantity', 'date', 'due_date'].includes(key);
}

/** Formats a single report cell into Arabic text (dates, money, enum labels). */
export function formatReportCell(reportKey, key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'code') return String(value);
  if (MONEY_COLUMNS.has(key)) return formatMoney(value);
  if (key === 'quantity') return formatNumber(value, 3);
  if (key === 'count') return formatNumber(value, 0);
  if (key === 'date') {
    return /^\d{4}-\d{2}$/.test(String(value)) ? formatMonth(value) : formatDate(value);
  }
  if (key === 'due_date') return formatDate(value);
  if (key === 'type') {
    if (reportKey === 'expenses') return labelOf(ar.expenseCategories, value, 'أخرى');
    if (reportKey === 'funding') return labelOf(ar.fundingTypes, value, 'تمويل');
    if (reportKey === 'liabilities') return labelOf(ar.debtTypes, value, 'التزام');
    if (reportKey === 'cash_flow') return referenceTypeLabel(value);
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  if (typeof value === 'object') return '—';
  return String(value);
}

/** Scalar totals for display as summary cards/chips (arrays and objects excluded). */
export function reportScalarTotals(report) {
  const totals = report?.totals || {};
  const labels = ar.reports.totalLabels;
  return Object.entries(totals)
    .filter(([, value]) => value === null || typeof value !== 'object')
    .map(([key, value]) => {
      const label = labels[key] || key;
      const isFlag = key === 'equation_balanced' || typeof value === 'boolean';
      const text = isFlag
        ? (value ? ar.reports.balanced : ar.reports.notBalanced)
        : key === 'count'
          ? formatNumber(value, 0)
          : formatMoney(value);
      return { key, label, text, isFlag, value };
    });
}

// Spreadsheet formula injection guard shared by every frontend CSV export.
// String cells that start with a formula/command trigger are prefixed with an
// apostrophe, while plain negative numeric strings (-250, -10.5) stay numeric.
const CSV_FORMULA_START = /^[=+\-@\t\r]/;
const NUMERIC_STRING = /^-?\d+(?:\.\d+)?$/;

function csvFormulaSafe(str) {
  if (str === '') return str;
  if (!CSV_FORMULA_START.test(str)) return str;
  if (NUMERIC_STRING.test(str)) return str;
  return `'${str}`;
}

function csvEscape(value) {
  if (value === null || value === undefined) return '""';
  if (typeof value === 'number') return `"${String(value)}"`;
  const str = typeof value === 'object' ? '' : csvFormulaSafe(String(value));
  return `"${str.replace(/"/g, '""')}"`;
}

function csvCellValue(reportKey, key, value) {
  if (value === null || value === undefined || value === '') return '';
  // Money exported as exact decimal NIS with trailing zeros trimmed (24705, 10.5).
  if (MONEY_COLUMNS.has(key)) return agorotsToNisInput(value);
  if (key === 'date' && /^\d{4}-\d{2}-\d{2}/.test(String(value))) return String(value).slice(0, 10);
  if (key === 'due_date') return String(value).slice(0, 10);
  return formatReportCell(reportKey, key, value);
}

/** Builds a complete UTF-8 CSV body (BOM prepended by downloadCsv) from a report. */
export function buildReportCsv(report, businessName, rangeLabel) {
  const lines = [];
  lines.push([report.title_ar, businessName || '', rangeLabel || ''].map(csvEscape).join(','));
  lines.push(report.columns.map((c) => csvEscape(c.label)).join(','));

  for (const row of report.rows) {
    lines.push(report.columns.map((c) => csvEscape(csvCellValue(report.key, c.key, row[c.key]))).join(','));
  }

  const totals = reportScalarTotals(report);
  if (totals.length) {
    lines.push('');
    lines.push(csvEscape(ar.reports.totalsTitle));
    for (const t of totals) {
      lines.push([t.label, t.text].map(csvEscape).join(','));
    }
  }

  if (Array.isArray(report.totals?.purchased_during_period) && report.totals.purchased_during_period.length) {
    lines.push('');
    lines.push(csvEscape(ar.reports.purchasedByItemTitle));
    lines.push([ar.fields.itemName, ar.fields.quantity, ar.fields.total].map(csvEscape).join(','));
    for (const item of report.totals.purchased_during_period) {
      lines.push([
        item.party,
        csvCellValue(report.key, 'quantity', item.quantity),
        csvCellValue(report.key, 'amount', item.amount),
      ].map(csvEscape).join(','));
    }
  }

  if (report.notes_ar) {
    lines.push('');
    lines.push(csvEscape(report.notes_ar));
  }

  return `${lines.join('\r\n')}\r\n`;
}
