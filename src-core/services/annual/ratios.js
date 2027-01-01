import { getPeriodTrialBalance } from '../../accounting/journal.js';
import { getSetting } from '../../db/connection.js';
import { historicalInventoryValuation } from './inventory.js';
import { calculateProfitAndLoss } from './profit-and-loss.js';
import { buildAnnualReport, dayBefore, kpi, section, sum } from './context.js';

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

function formatResult(value, kind) {
  if (kind === 'percent') return `${Number(value).toFixed(2)}%`;
  if (kind === 'times') return `${Number(value).toFixed(2)} مرة`;
  if (kind === 'money') return `${(Number(value) / 100).toFixed(2)} شيكل`;
  return String(value);
}

function buildRatio({
  key, name_ar, formula_ar, sources_ar, available, result, result_kind = 'percent',
  explanation_ar, warning_ar, unavailable_reason_ar = '', extra = {},
}) {
  const isAvailable = Boolean(available) && result !== null && result !== undefined && Number.isFinite(Number(result));
  return {
    key,
    name_ar,
    formula_ar,
    sources_ar,
    available: isAvailable,
    result: isAvailable ? round2(Number(result)) : null,
    result_kind,
    result_text: isAvailable ? formatResult(Number(result), result_kind) : 'غير متاح',
    unavailable_reason_ar: isAvailable ? '' : (unavailable_reason_ar || 'البيانات المطلوبة غير متوفرة.'),
    explanation_ar,
    warning_ar,
    status_ar: isAvailable ? 'متاح' : 'غير متاح',
    ...extra,
  };
}

export function calculateAnnualRatios(db, ctx) {
  const pnl = calculateProfitAndLoss(db, ctx.year_start, ctx.year_end);
  const sales = pnl.sales_revenue;
  const cogs = pnl.cogs;
  const net = pnl.net_result;
  const accountingStart = getSetting(db, 'accounting_start_date') || '2026-01-01';
  const startYear = Number(accountingStart.slice(0, 4));

  const ratios = [];

  // 1. Sales growth — comparable closed/full years only, prior 401 > 0.
  {
    const priorYear = ctx.year - 1;
    const priorRow = db.prepare('SELECT * FROM fiscal_years WHERE year = ?').get(priorYear);
    let available = false;
    let result = null;
    let reason = '';
    let priorSales = null;
    if (ctx.is_partial) {
      reason = 'السنة الحالية جزئية ولا تُقارن بسنة كاملة.';
    } else if (!ctx.is_closed) {
      reason = 'السنة الحالية ما زالت مفتوحة؛ نمو المبيعات يتطلب سنة مالية مغلقة وقابلة للمقارنة.';
    } else if (!priorRow || priorYear < startYear) {
      reason = 'لا توجد سنة مالية سابقة مسجلة للمقارنة.';
    } else if (priorRow.status !== 'closed') {
      reason = 'السنة المالية السابقة غير مغلقة؛ لا يمكن المقارنة.';
    } else if (priorRow.year_start > `${priorYear}-01-01`) {
      reason = 'السنة المالية السابقة جزئية ولا تُقارن بسنة كاملة.';
    } else {
      const priorPnl = calculateProfitAndLoss(db, priorRow.year_start, priorRow.year_end);
      priorSales = priorPnl.sales_revenue;
      if (priorSales <= 0) {
        reason = 'إيرادات المبيعات (401) للسنة السابقة غير موجبة؛ لا يمكن حساب نسبة النمو.';
      } else {
        result = ((sales - priorSales) / priorSales) * 100;
        available = true;
      }
    }
    ratios.push(buildRatio({
      key: 'sales_growth',
      name_ar: 'نمو المبيعات',
      formula_ar: '((إيرادات المبيعات 401 للسنة الحالية − إيرادات المبيعات 401 للسنة السابقة) ÷ إيرادات المبيعات 401 للسنة السابقة) × 100',
      sources_ar: 'الحساب 401 (صافي حركة الدائن) لكل من السنة الحالية والسابقة باستثناء قيود قيود إقفال السنة المالية؛ بيانات السنوات المالية (بيانات السنوات المالية).',
      available,
      result,
      result_kind: 'percent',
      explanation_ar: 'يقيس نسبة تغير إيرادات المبيعات (حساب 401) عن السنة المالية السابقة. لا يشمل الدعم والإيرادات الأخرى (402).',
      warning_ar: 'لا تُقارن سنة جزئية بسنة كاملة، ولا تُستخدم سنة مالية مفتوحة. النمو محسوب من إيرادات المبيعات فقط، وقد يتأثر بمزيج الأسعار والكميات دون تفصيل.',
      unavailable_reason_ar: reason,
      extra: { prior_sales_revenue: priorSales },
    }));
  }

  // 2. Gross profit margin — requires 401 > 0 and recorded 501 > 0.
  {
    let available = false;
    let result = null;
    let reason = '';
    if (sales <= 0) reason = 'إيرادات المبيعات (401) غير موجبة؛ لا يمكن احتساب الهامش.';
    else if (cogs <= 0) reason = 'لا توجد قيود مسجلة على تكلفة البضاعة المباعة (501)؛ احتساب الهامش سيكون مضللاً.';
    else { result = ((sales - cogs) / sales) * 100; available = true; }
    ratios.push(buildRatio({
      key: 'gross_profit_margin',
      name_ar: 'هامش الربح الإجمالي',
      formula_ar: '((401 − 501) ÷ 401) × 100 = مجمل الربح ÷ إيرادات المبيعات 401',
      sources_ar: 'الحسابان 401 و501 باستثناء قيود قيود إقفال السنة المالية.',
      available,
      result,
      result_kind: 'percent',
      explanation_ar: 'نسبة مجمل الربح إلى إيرادات المبيعات (401)، حيث مجمل الربح = 401 − 501. يقيس ربحية المبيعات قبل المصروفات التشغيلية والدعم.',
      warning_ar: 'تحذير: 501 يعتمد على قيود استهلاك يدوية وغير مرتبط بالإنتاج أو الكميات المبيعة؛ قد يكون الهامش غير دقيق. لا يشمل 402.',
      unavailable_reason_ar: reason,
    }));
  }

  // 3. Net profit margin — requires 401 > 0 and recorded 501 > 0.
  {
    let available = false;
    let result = null;
    let reason = '';
    if (sales <= 0) reason = 'إيرادات المبيعات (401) غير موجبة؛ لا يمكن احتساب الهامش.';
    else if (cogs <= 0) reason = 'لا توجد قيود مسجلة على تكلفة البضاعة المباعة (501)؛ احتساب الهامش سيكون مضللاً.';
    else { result = (net / sales) * 100; available = true; }
    ratios.push(buildRatio({
      key: 'net_profit_margin',
      name_ar: 'هامش صافي الربح',
      formula_ar: '(صافي النتيجة ÷ 401) × 100، حيث صافي النتيجة = 401 + 402 − 501 − مصروفات 502–514 باستثناء قيود إقفال السنة المالية',
      sources_ar: 'الحسابات 401 و402 و501–514 باستثناء قيود قيود إقفال السنة المالية.',
      available,
      result,
      result_kind: 'percent',
      explanation_ar: 'نسبة صافي الربح أو الخسارة إلى إيرادات المبيعات (401). يشمل البسط الإيرادات الأخرى والدعم (402) وجميع المصروفات.',
      warning_ar: 'تحذير: يعتمد على 501 المسجل يدوياً وقد تكون تكلفة البضاعة المباعة ناقصة؛ كما أن إدراج 402 في البسط قد يرفع الهامش دون أن يكون ناتجاً عن المبيعات.',
      unavailable_reason_ar: reason,
    }));
  }

  // 4. Operating expense ratio — 401 > 0, does not require COGS.
  {
    const available = sales > 0;
    const result = available ? (pnl.operating_expenses / sales) * 100 : null;
    ratios.push(buildRatio({
      key: 'operating_expense_ratio',
      name_ar: 'نسبة المصروفات التشغيلية',
      formula_ar: '(مجموع المصروفات التشغيلية 502–514 باستثناء 501 ÷ 401) × 100',
      sources_ar: 'أرصدة حسابات المصروفات 502–514 باستثناء 501 (بما فيها 5131 والحسابات الفرعية المخصصة) والحساب 401، باستثناء قيود إقفال السنة المالية.',
      available,
      result,
      result_kind: 'percent',
      explanation_ar: 'نسبة المصروفات التشغيلية (502–514 عدا 501) إلى إيرادات المبيعات 401؛ تقيس عبء المصروفات التشغيلية مقارنة بالمبيعات.',
      warning_ar: 'لا تعتمد على تكلفة البضاعة المباعة (501)، لكنها تشمل الهالك 514 وفروق التسوية النقدية 5131 حسب القيد؛ وقد تختلف عن مصروفات التشغيل الجارية إذا كانت هذه البنود جوهرية. الدعم 402 ليس في المقام.',
      unavailable_reason_ar: 'إيرادات المبيعات (401) غير موجبة؛ لا يمكن احتساب النسبة.',
    }));
  }

  // 5. Owner withdrawals ratio — positive net profit and recorded COGS when sales > 0.
  {
    const periodTb = getPeriodTrialBalance(db, ctx.year_start, ctx.year_end, { excludeYearEndClose: true });
    const codeBalance = (code) => Number(periodTb.find((a) => a.code === code)?.balance ?? 0);
    const ownerWithdrawals = codeBalance('302');
    const familyWithdrawals = codeBalance('3021');
    const otherWithdrawals = codeBalance('3022');
    const totalWithdrawals = ownerWithdrawals + familyWithdrawals + otherWithdrawals;
    let available = false;
    let result = null;
    let reason = '';
    if (net <= 0) {
      reason = 'صافي الربح صفر أو سالب؛ نسبة السحوبات مقابل الخسارة ليست ذات معنى.';
    } else if (sales > 0 && cogs <= 0) {
      reason = 'لا توجد قيود مسجلة على تكلفة البضاعة المباعة (501)؛ صافي الربح غير موثوق لاحتساب نسبة السحوبات.';
    } else {
      result = (totalWithdrawals / net) * 100;
      available = true;
    }
    ratios.push(buildRatio({
      key: 'owner_withdrawals_ratio',
      name_ar: 'نسبة سحوبات المالك',
      formula_ar: '(إجمالي السحوبات النهائية ÷ صافي الربح) × 100، حيث السحوبات النهائية = صافي الحركة المدينة في الحسابات 302 + 3021 + 3022 خلال السنة المالية باستثناء قيود الإقفال',
      sources_ar: 'الحسابات 302 و3021 و3022 (صافي الحركة المدينة خلال السنة باستثناء قيود الإقفال) وصافي النتيجة من قائمة الدخل.',
      available,
      result,
      result_kind: 'percent',
      explanation_ar: 'نسبة إجمالي السحوبات النهائية (المالك والعائلة وسحوبات أخرى؛ الحسابات 302 و3021 و3022) إلى صافي الربح. تبين الجزء من الربح الذي تم سحبه، وليست مصروفاً.',
      warning_ar: 'تشمل السحوبات النهائية فقط ولا تشمل السلف القابلة للاسترداد (103/1031). تتأثر بدقة صافي الربح، خصوصاً اكتمال 501؛ وإذا كان صافي الربح صفراً أو سالباً لا تُحتسب النسبة.',
      unavailable_reason_ar: reason,
      extra: {
        total_withdrawals: totalWithdrawals,
        withdrawal_split: {
          owner_personal_302: ownerWithdrawals,
          family_3021: familyWithdrawals,
          other_3022: otherWithdrawals,
        },
      },
    }));
  }

  // 6. Current ratio — always unavailable without current/non-current classification.
  ratios.push(buildRatio({
    key: 'current_ratio',
    name_ar: 'نسبة التداول',
    formula_ar: 'الأصول المتداولة ÷ الخصوم المتداولة',
    sources_ar: 'تصنيف الأصول والخصوم إلى متداولة وغير متداولة، مع تواريخ الاستحقاق ومدد القروض.',
    available: false,
    result: null,
    result_kind: 'ratio',
    explanation_ar: 'تقيس قدرة الأصول المتداولة على تغطية الخصوم المتداولة. تتطلب تصنيفاً متداولاً/غير متداول وتواريخ استحقاق.',
    warning_ar: 'لا يمكن احتساب النسبة حالياً: لا يوجد تصنيف للأصول والخصوم المتداولة، ولا لمدد القروض أو تواريخ استحقاق الالتزامات المرتبطة بالمشتريات والمصروفات. لن يُعرض رقم تقريبي لتجنب التضليل.',
    unavailable_reason_ar: 'لا يوجد تصنيف للأصول والخصوم إلى متداولة وغير متداولة ولا تواريخ استحقاق للقروض والالتزامات المرتبطة بالمشتريات والمصروفات؛ لا تُعرض نسبة تقريبية.',
  }));

  // 7. Inventory turnover — average book inventory > 0 and recorded 501 > 0.
  {
    const openingInventory = sum(historicalInventoryValuation(db, dayBefore(ctx.year_start)), 'book_value');
    const closingInventory = sum(historicalInventoryValuation(db, ctx.year_end), 'book_value');
    const averageInventory = (openingInventory + closingInventory) / 2;
    let available = false;
    let result = null;
    let reason = '';
    if (averageInventory <= 0) {
      reason = 'متوسط المخزون الدفتري صفر أو سالب؛ لا يمكن احتساب معدل الدوران.';
    } else if (cogs <= 0) {
      reason = 'لا توجد قيود على تكلفة البضاعة المباعة (501)؛ لا يمكن احتساب معدل الدوران.';
    } else {
      result = cogs / averageInventory;
      available = true;
    }
    ratios.push(buildRatio({
      key: 'inventory_turnover',
      name_ar: 'معدل دوران المخزون',
      formula_ar: '501 ÷ ((رصيد 104 أول الفترة + رصيد 104 آخر الفترة) ÷ 2) باستخدام قيمة المخزون الدفتري التاريخية من الحركات',
      sources_ar: 'الحساب 501 والحساب 104 أول وآخر الفترة (قيمة المخزون الدفتري التاريخية من الحركات) باستثناء قيود إقفال السنة المالية.',
      available,
      result,
      result_kind: 'times',
      explanation_ar: 'عدد مرات استهلاك/صرف المخزون الدفتري خلال الفترة، بناءً على تكلفة البضاعة المباعة المسجلة (501) ومتوسط رصيد المخزون الدفتري (104). ليس مقياساً للتحقق المادي.',
      warning_ar: 'تحذير: 501 يعتمد على قيود استهلاك يدوية وقد يكون ناقصاً، و104 قيمة دفترية تاريخية غير مؤكدة بجرد فعلي؛ لذلك النسبة إرشادية ولا تعكس دوران المخزون الفعلي. لا تُفهرس سنوياً للفترات الجزئية أو المفتوحة.',
      unavailable_reason_ar: reason,
      extra: {
        opening_book_inventory: openingInventory,
        closing_book_inventory: closingInventory,
        average_book_inventory: averageInventory,
      },
    }));
  }

  // 8. Average daily sales — official indicator always unavailable; auxiliary proxy separate.
  ratios.push(buildRatio({
    key: 'average_daily_sales',
    name_ar: 'متوسط المبيعات اليومي',
    formula_ar: 'إجمالي المبيعات ÷ عدد أيام التشغيل الفعلية',
    sources_ar: 'إجمالي المبيعات وسجل أيام التشغيل الفعلية (غير متوفر في النظام).',
    available: false,
    result: null,
    result_kind: 'money',
    explanation_ar: 'يقيس متوسط قيمة المبيعات اليومية استناداً إلى أيام التشغيل الفعلية. لا يتوفر في النظام سجل لأيام التشغيل الفعلية.',
    warning_ar: 'المؤشر الرسمي غير متاح لعدم وجود سجل لأيام التشغيل الفعلية. لا تُستخدم أيام المبيعات المسجلة كبديل معتمد لأن أيام العمل التي لم تُسجل فيها مبيعات قد تغيب عن الحساب.',
    unavailable_reason_ar: 'لا يتوفر في النظام سجل لأيام التشغيل الفعلية؛ لا يمكن احتساب المؤشر الرسمي.',
  }));

  const salesAgg = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total,
      COUNT(DISTINCT sale_date) AS days
    FROM sales
    WHERE is_voided = 0 AND sale_date >= ? AND sale_date <= ?`).get(ctx.year_start, ctx.year_end);
  const proxyTotal = Number(salesAgg.total);
  const proxyDays = Number(salesAgg.days);
  const proxyAvailable = proxyTotal > 0 && proxyDays > 0;
  const proxyResult = proxyAvailable ? proxyTotal / proxyDays : null;
  const auxiliaryProxy = {
    key: 'average_sales_per_recorded_sale_day',
    name_ar: 'متوسط المبيعات لكل يوم بيع مسجل — مؤشر مساعد غير معتمد',
    label_ar: 'متوسط المبيعات لكل يوم بيع مسجل — مؤشر مساعد غير معتمد',
    formula_ar: 'إجمالي المبيعات لنشاط البيع ÷ عدد تواريخ البيع الفريدة التي تحتوي مبيعات نشطة',
    sources_ar: 'سجلات المبيعات النشطة وتاريخ البيع (تاريخ البيع) خلال الفترة، مع مطابقتها للحساب 401.',
    available: proxyAvailable,
    result: proxyAvailable ? Math.round(proxyResult) : null,
    result_kind: 'money',
    result_text: proxyAvailable ? `${(proxyResult / 100).toFixed(2)} شيكل لكل يوم بيع مسجل` : 'غير متاح',
    total_sales: proxyTotal,
    distinct_sale_dates: proxyDays,
    unavailable_reason_ar: proxyAvailable ? '' : 'لا توجد مبيعات مسجلة خلال السنة.',
    explanation_ar: 'مؤشر مساعد غير معتمد يعرض متوسط المبيعات على الأيام التي سُجلت فيها مبيعات فقط. ليس عدد أيام التشغيل الفعلية ولا يُستخدم بدلاً من المؤشر الرسمي.',
    warning_ar: 'ليس عدد أيام التشغيل الفعلية؛ الأيام التي لا توجد فيها مبيعات مسجلة لا تظهر، وقد يبالغ المتوسط إذا كانت هناك أيام عمل بلا مبيعات أو مبيعات غير مسجلة.',
    is_official: false,
  };

  return { ratios, auxiliary_proxy: auxiliaryProxy, pnl };
}

export function generateAnnualFinancialRatios(db, ctx) {
  const { ratios, auxiliary_proxy: proxy, pnl } = calculateAnnualRatios(db, ctx);
  const availableCount = ratios.filter((r) => r.available).length;
  const unavailableCount = ratios.length - availableCount;

  const ratioRows = ratios.map((r) => ({
    name: r.name_ar,
    formula: r.formula_ar,
    sources: r.sources_ar,
    result: r.available ? r.result_text : `غير متاح — ${r.unavailable_reason_ar}`,
    explanation: r.explanation_ar,
    warning: r.warning_ar,
    status: r.status_ar,
  }));
  const proxyRow = {
    name: proxy.name_ar,
    formula: proxy.formula_ar,
    sources: proxy.sources_ar,
    result: proxy.available ? proxy.result_text : `غير متاح — ${proxy.unavailable_reason_ar}`,
    explanation: proxy.explanation_ar,
    warning: proxy.warning_ar,
    status: proxy.available ? 'متاح (مساعد)' : 'غير متاح',
  };
  const columns = [
    { key: 'name', label: 'المؤشر', kind: 'text' },
    { key: 'formula', label: 'الصيغة', kind: 'text' },
    { key: 'sources', label: 'المصادر المطلوبة', kind: 'text' },
    { key: 'result', label: 'النتيجة', kind: 'text' },
    { key: 'explanation', label: 'الشرح', kind: 'text' },
    { key: 'warning', label: 'تحذير جودة البيانات', kind: 'text' },
    { key: 'status', label: 'الحالة', kind: 'text' },
  ];

  const warnings = [
    'المؤشرات غير المتاحة لا تُعرض بأرقام تقريبية؛ يُذكر سبب عدم الإتاحة بدلاً من قيمة مضللة.',
    'المؤشرات المعتمدة على 501 ترث محدودية تكلفة البضاعة المباعة المسجلة يدوياً دون ربط بالإنتاج أو الكميات المبيعة.',
  ];
  if (!pnl.cogs_recorded) {
    warnings.push('لا توجد قيود على حساب تكلفة البضاعة المباعة (501) خلال السنة؛ هوامش الربح ونسبة السحوبات ومعدل دوران المخزون غير متاحة لهذا السبب.');
  }
  if (!ctx.is_closed || ctx.is_partial) {
    warnings.push('السنة المالية الحالية مفتوحة أو جزئية؛ النتائج أولية وغير محوّلة سنوياً.');
  }

  return buildAnnualReport(ctx, 'annual_financial_ratios', 'المؤشرات المالية السنوية', {
    sections: [
      section('annual_ratios', 'المؤشرات المالية السنوية', columns, ratioRows),
      section(
        'auxiliary_proxy',
        'مؤشر مساعد منفصل غير معتمد — متوسط المبيعات لكل يوم بيع مسجل',
        columns,
        [proxyRow],
        {
          notes_ar: proxy.warning_ar,
        },
      ),
    ],
    ratios,
    auxiliary_proxy: proxy,
    kpis: [
      kpi('ratios_count', 'عدد المؤشرات', ratios.length, 'number'),
      kpi('available_count', 'مؤشرات متاحة', availableCount, 'number'),
      kpi('unavailable_count', 'مؤشرات غير متاحة', unavailableCount, 'number'),
      kpi('auxiliary_status', 'المؤشر المساعد (غير معتمد)', proxy.available ? 'متاح كمساعد' : 'غير متاح', 'text'),
    ],
    totals: {
      ratios_count: ratios.length,
      available_count: availableCount,
      unavailable_count: unavailableCount,
      auxiliary_available: proxy.available,
      auxiliary_result: proxy.result,
      auxiliary_distinct_sale_dates: proxy.distinct_sale_dates,
    },
    notes_ar: 'المؤشرات المالية السنوية: لكل مؤشر الصيغة والمصادر والنتيجة أو «غير متاح» مع السبب، وشرح مختصر وتحذير جودة بيانات. لا تُحتسب النسب عند غياب البيانات اللازمة أو كون المقام صفراً/سالباً حيث لا يصح. المؤشر المساعد لمتوسط المبيعات لكل يوم بيع مسجل منفصل وغير معتمد ولا يُستخدم كبديل عن أيام التشغيل الفعلية.',
    warnings,
  });
}
