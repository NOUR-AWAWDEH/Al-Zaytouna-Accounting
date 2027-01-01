import { AppError } from '../../errors.js';
import { previewFiscalYearClose } from '../fiscal-years.js';
import { runAnnualAnomalyChecks } from './anomaly.js';
import { calculateProfitAndLoss } from './profit-and-loss.js';
import { buildAnnualReport, kpi, section } from './context.js';

const STATUS_AR = Object.freeze({
  ok: 'سليم',
  warning: 'تحذير',
  blocker: 'مانع نظامي قائم',
  info: 'معلومة',
});

function item(area, title, status, details) {
  return { area, item: title, status, status_ar: STATUS_AR[status] ?? status, details };
}

/**
 * Formal year-end checklist reusing the fiscal-year close preview. It is
 * read-only and never adds new close blockers: `can_close` and the existing
 * system blockers come straight from previewFiscalYearClose.
 */
export function generateYearEndChecklist(db, ctx) {
  let preview = null;
  let previewErrorAr = '';
  try {
    preview = previewFiscalYearClose(db, ctx.year, { today: ctx.today });
  } catch (error) {
    if (error instanceof AppError && ['FISCAL_YEAR_NOT_ELIGIBLE', 'FISCAL_YEAR_NOT_FOUND'].includes(error.code)) {
      previewErrorAr = error.messageAr;
    } else {
      throw error;
    }
  }

  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const checks = runAnnualAnomalyChecks(db, ctx);
  const items = [];

  if (preview) {
    const alreadyClosed = preview.already_closed;
    items.push(item(
      'السنة المالية',
      'حالة السنة المالية',
      alreadyClosed ? 'ok' : 'info',
      alreadyClosed
        ? `السنة المالية ${ctx.year} مغلقة.`
        : `السنة المالية ${ctx.year} مفتوحة (${ctx.is_partial ? 'فترة جزئية' : 'سنة كاملة'})${preview.eligible_to_close ? ' وجاهزة للإقفال.' : ' ولم تنتهِ بعد.'}`,
    ));
    if (preview.earlier_open_years.length) {
      items.push(item(
        'السنة المالية',
        'سنوات مالية أقدم مفتوحة',
        'blocker',
        `يجب إقفال السنوات الأقدم أولاً: ${preview.earlier_open_years.join('، ')}.`,
      ));
    }
    if (preview.unclosed_cash_days.length) {
      items.push(item(
        'السنة المالية',
        'أيام نقدية غير مغلقة قبل الإقفال',
        'blocker',
        `أيام نقدية غير مغلقة: ${preview.unclosed_cash_days.map((d) => d.date).join('، ')}.`,
      ));
    }
    items.push(item(
      'قيد الإقفال',
      'قيد إقفال السنة المالية',
      preview.already_closed
        ? (preview.closing_journal_entry_id ? 'ok' : 'info')
        : (preview.closing_journal_required ? 'info' : 'ok'),
      preview.already_closed
        ? (preview.closing_journal_entry_id
          ? 'تم إنشاء قيد إقفال السنة عند الإقفال.'
          : 'السنة مغلقة دون قيد إقفال لعدم وجود إيرادات أو مصروفات.')
        : (preview.closing_journal_required
          ? `سيُنشأ قيد إقفال متوازن بإجمالي ${preview.totals.debit} مدين و${preview.totals.credit} دائن.`
          : 'لا توجد إيرادات أو مصروفات خلال السنة؛ ستُقفل بدون قيد إقفال.'),
    ));
    const opening = preview.opening_balances;
    items.push(item(
      'الأرصدة الافتتاحية',
      'توازن الأرصدة الافتتاحية للسنة التالية',
      opening.totals.debit === opening.totals.credit ? 'ok' : 'warning',
      opening.totals.debit === opening.totals.credit
        ? 'الأرصدة الافتتاحية المشتقة متوازنة.'
        : 'الأرصدة الافتتاحية المشتقة غير متوازنة؛ راجع القيود.',
    ));
  } else {
    items.push(item(
      'السنة المالية',
      'حالة السنة المالية',
      'info',
      previewErrorAr || 'مراجعة الإقفال غير متاحة لهذه السنة.',
    ));
  }

  // COGS limitation is a warning only, never a closing blocker.
  items.push(item(
    'تكلفة البضاعة المباعة',
    'وجود قيود على حساب 501',
    pnl.cogs_recorded ? 'ok' : 'warning',
    pnl.cogs_recorded
      ? 'توجد قيود على 501، لكنها تعتمد على استهلاك يدوي غير مرتبط بالإنتاج أو الكميات المبيعة؛ دقة مجمل الربح محدودة.'
      : 'تنبيه: لا توجد قيود على 501 حتى نهاية السنة؛ مجمل الربح يعكس المبيعات دون تكلفة بضاعة مباعة. هذا تحذير ولا يمنع الإقفال.',
  ));

  // Non-blocking warnings from the anomaly review.
  for (const check of checks) {
    if (check.status !== 'warning') continue;
    // Skip reminders already represented by preview blockers to avoid duplicate noisy items.
    if (preview && (check.check.includes('الأيام النقدية غير المغلقة') && preview.unclosed_cash_days.length)) continue;
    if (preview && (check.check.includes('سنوات مالية أقدم') && preview.earlier_open_years.length)) continue;
    items.push(item('تنبيهات الرقابة (لا تمنع الإقفال)', check.check, 'warning', check.details));
  }

  const warningItems = items.filter((i) => i.status === 'warning');
  const blockerItems = items.filter((i) => i.status === 'blocker');
  const warnings = warningItems.map((i) => `${i.item}: ${i.details}`);
  const blockers = blockerItems.map((i) => `${i.item}: ${i.details}`);
  const canClose = preview ? preview.can_close : false;
  const alreadyClosed = preview ? preview.already_closed : ctx.is_closed;
  const closeEligible = preview ? preview.eligible_to_close : false;

  return buildAnnualReport(ctx, 'year_end_checklist', 'قائمة تحقق إقفال السنة', {
    sections: [
      section(
        'checklist',
        'بنود قائمة التحقق',
        [
          { key: 'area', label: 'المجال', kind: 'text' },
          { key: 'item', label: 'البند', kind: 'text' },
          { key: 'status_ar', label: 'الحالة', kind: 'text' },
          { key: 'details', label: 'التفاصيل', kind: 'text' },
        ],
        items,
        {
          notes_ar: 'قائمة التحقق للعرض فقط وتعيد استخدام مراجعة إقفال السنة المالية دون إضافة أي مانع إقفال جديد. التحذيرات الناتجة عن التسويات والمخزون وتكلفة البضاعة المباعة لا تمنع الإقفال.',
        },
      ),
    ],
    kpis: [
      kpi('can_close', 'أهلية الإقفال وفق المراجعة الحالية', canClose ? 'نعم' : 'لا', 'text'),
      kpi('warning_count', 'تنبيهات (لا تمنع الإقفال)', warningItems.length, 'number'),
      kpi('blocker_count', 'موانع نظامية قائمة', blockerItems.length, 'number'),
      kpi('already_closed', 'حالة السنة', alreadyClosed ? 'مغلقة' : 'مفتوحة', 'text'),
    ],
    totals: {
      can_close: canClose,
      already_closed: alreadyClosed,
      eligible_to_close: closeEligible,
      warning_count: warningItems.length,
      blocker_count: blockerItems.length,
      items_count: items.length,
      closing_journal_required: preview ? preview.closing_journal_required : false,
    },
    notes_ar: 'قائمة تحقق إقفال السنة المالية — تنبيهات فقط ولا تضيف موانع إقفال جديدة؛ الموانع النظامية هي نفسها المعروضة في مراجعة الإقفال.',
    warnings,
    extra: {
      system_blockers: blockers,
      preview_summary: preview ? {
        year: preview.year,
        can_close: preview.can_close,
        already_closed: preview.already_closed,
        eligible_to_close: preview.eligible_to_close,
        earlier_open_years: preview.earlier_open_years,
        unclosed_cash_days: preview.unclosed_cash_days,
        closing_journal_required: preview.closing_journal_required,
      } : null,
      checklist_items: items,
    },
  });
}
