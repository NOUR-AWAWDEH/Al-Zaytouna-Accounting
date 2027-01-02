export class AppError extends Error {
  constructor(code, messageAr, details = null) {
    super(messageAr);
    this.name = 'AppError';
    this.code = code;
    this.messageAr = messageAr;
    this.details = details;
  }
}

export const errors = {
  invalidDate: (date) => new AppError('INVALID_DATE', `التاريخ غير صالح: ${date}. استخدم الصيغة YYYY-MM-DD`),
  beforeStartDate: (start) => new AppError('BEFORE_START_DATE', `لا يمكن تسجيل عملية قبل تاريخ بداية النظام (${start})`),
  invalidAmount: () => new AppError('INVALID_AMOUNT', 'المبلغ يجب أن يكون رقماً موجباً أكبر من صفر'),
  invalidAccount: (code) => new AppError('INVALID_ACCOUNT', `رقم الحساب غير موجود أو غير نشط: ${code}`),
  unbalanced: (debit, credit) => new AppError('UNBALANCED_JOURNAL', `القيد غير متوازن: المدين ${debit} لا يساوي الدائن ${credit}`),
  noJournal: (type, id) => new AppError('JOURNAL_NOT_FOUND', `لا يوجد قيد نشط للعملية ${type} رقم ${id}`),
  notFound: (entity) => new AppError('NOT_FOUND', `${entity} غير موجود`),
  alreadyClosed: (date) => new AppError('SESSION_ALREADY_CLOSED', `تم إقفال اليومية النقدية لتاريخ ${date} مسبقاً`),
  closedThrough: (date, lastClosed) => new AppError('SESSION_ALREADY_CLOSED', `يومية النقدية مقفلة حتى تاريخ ${lastClosed}؛ لا يمكن إقفال يومية ${date} بعد إقفال تاريخ لاحق`),
  earlierSessionOpen: (last) => new AppError('OUT_OF_ORDER_SESSION', `يجب إقفال اليومية النقدية بتاريخ ${last} قبل إقفال تاريخ سابق`),
  differenceNoteRequired: () => new AppError('CASH_DIFFERENCE_NOTE_REQUIRED', 'يوجد فرق بين الرصيد المتوقع والفعلي؛ يرجى إدخال توضيح للفرق'),
  derivedNoteRequired: () => new AppError('CASH_DIFFERENCE_NOTE_REQUIRED', 'الإغلاق التقديري يتطلب كتابة توضيح لسبب عدم العدّ الفعلي للنقدية في ذلك اليوم'),
  skippedUnclosedDays: (dates) => new AppError('SKIPPED_UNCLOSED_DAYS', `هناك أيام سابقة لم يتم إغلاقها: ${dates.join('، ')}. يجب إغلاقها أولاً أو تأكيد الإغلاق المجمّع صراحةً`),
  combinedCloseOwnerOnly: (dates) => new AppError('COMBINED_CLOSE_OWNER_ONLY', `الإغلاق المجمّع للأيام السابقة (${dates.join('، ')}) يتطلب صلاحية المالك؛ يجب إغلاق الأيام السابقة منفصلة أو قيام المالك بالإقفال`),
  derivedCashInvalid: (messageAr) => new AppError('INVALID_DERIVED_CASH', messageAr),
  invalidClosingMethod: () => new AppError('INVALID_CLOSING_METHOD', 'طريقة الإغلاق النقدي غير صالحة؛ استخدم الإغلاق الفعلي أو التقديري أو المجمّع'),
  paidLiability: () => new AppError('PAID_LIABILITY', 'لا يمكن تعديل أو إلغاء عملية مرتبطة بذمة تم سداد جزء منها'),
  unsettledWithdrawal: () => new AppError('UNSETTLED_WITHDRAWAL', 'لا يمكن تعديل أو إلغاء سلفة تم استرداد جزء منها'),
  invalidBackup: () => new AppError('INVALID_BACKUP', 'ملف النسخة الاحتياطية غير صالح أو تالف'),
  fiscalYearClosed: (year, yearEnd) => new AppError(
    'FISCAL_YEAR_CLOSED',
    `السنة المالية ${year} مغلقة حتى تاريخ ${yearEnd}؛ لا يمكن إضافة أو تعديل أو إلغاء عمليات في سنة مالية مغلقة. استخدم فترة مالية مفتوحة لاحقة`,
  ),
  fiscalYearNotFound: (year) => new AppError('FISCAL_YEAR_NOT_FOUND', `السنة المالية ${year} غير معرفة أو تسبق تاريخ بداية المحاسبة`),
  fiscalYearAlreadyClosed: (year) => new AppError('FISCAL_YEAR_ALREADY_CLOSED', `تم إقفال السنة المالية ${year} مسبقاً`),
  fiscalYearNotEligible: (year) => new AppError('FISCAL_YEAR_NOT_ELIGIBLE', `لا يمكن إقفال السنة المالية ${year} قبل انتهاء تاريخها (${year}-12-31)`),
  fiscalYearEarlierOpen: (years) => new AppError(
    'EARLIER_FISCAL_YEAR_OPEN',
    `يجب إقفال السنوات المالية الأقدم أولاً: ${years.join('، ')}`,
  ),
  fiscalYearUnclosedCash: (dates) => new AppError(
    'UNCLOSED_CASH_DAYS',
    `لا يمكن إقفال السنة المالية قبل إغلاق الأيام النقدية التالية: ${dates.join('، ')}. استخدم شاشة الإغلاق النقدي اليومي لإغلاقها أولاً`,
  ),
  fiscalYearInvalid: () => new AppError('INVALID_FISCAL_YEAR', 'السنة المالية غير صالحة'),
  invalidDatePreset: () => new AppError('INVALID_DATE_PRESET', 'إعداد الفترة الزمنية غير صالح؛ استخدم يوماً أو أسبوعاً أو شهراً أو سنة أو فترة مخصصة'),
  unknownReport: () => new AppError('UNKNOWN_REPORT', 'التقرير المطلوب غير معروف'),
  internal: () => new AppError('INTERNAL_ERROR', 'حدث خطأ داخلي غير متوقع؛ يرجى المحاولة مرة أخرى'),
  badRequest: () => new AppError('BAD_REQUEST', 'طلب غير صالح؛ تعذّر قراءة البيانات المرسلة'),
  textTooLong: (maxLength) => new AppError('TEXT_TOO_LONG', `النص المدخل طويل جداً؛ الحد الأقصى ${maxLength} حرف`),
  tooManyItems: (maxItems) => new AppError('TOO_MANY_ITEMS', `عدد العناصر أكبر من الحد المسموح (${maxItems})`),
  payloadTooLarge: () => new AppError('PAYLOAD_TOO_LARGE', 'حجم الطلب كبير جداً؛ يرجى تقليل البيانات المرسلة'),
  moneyAuditFailed: () => new AppError(
    'MONEY_AUDIT_FAILED',
    'تعذّر تسجيل العملية في سجل التغييرات المالية؛ تم التراجع عن العملية بالكامل',
  ),
};
