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
  derivedCashInvalid: (messageAr) => new AppError('INVALID_DERIVED_CASH', messageAr),
  invalidClosingMethod: () => new AppError('INVALID_CLOSING_METHOD', 'طريقة الإغلاق النقدي غير صالحة؛ استخدم الإغلاق الفعلي أو التقديري أو المجمّع'),
  paidLiability: () => new AppError('PAID_LIABILITY', 'لا يمكن تعديل أو إلغاء عملية مرتبطة بذمة تم سداد جزء منها'),
  unsettledWithdrawal: () => new AppError('UNSETTLED_WITHDRAWAL', 'لا يمكن تعديل أو إلغاء سلفة تم استرداد جزء منها'),
  invalidBackup: () => new AppError('INVALID_BACKUP', 'ملف النسخة الاحتياطية غير صالح أو تالف'),
};
