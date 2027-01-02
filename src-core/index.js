import { openDatabase, getSetting, setSetting, withTransaction } from './db/connection.js';
import { getCashBalance, getJournal, getRawBalance, getTrialBalance, verifyAllJournalsBalanced } from './accounting/journal.js';
import { AppError, errors } from './errors.js';
import * as sales from './services/sales.js';
import * as purchases from './services/purchases.js';
import * as cogs from './services/cogs.js';
import * as wastage from './services/wastage.js';
import * as expenses from './services/expenses.js';
import * as funding from './services/funding.js';
import * as withdrawals from './services/withdrawals.js';
import * as liabilities from './services/liabilities.js';
import * as cash from './services/cash.js';
import * as fiscalYears from './services/fiscal-years.js';
import * as reports from './services/reports.js';
import * as annualReports from './services/annual-reports.js';
import * as pricing from './services/pricing.js';
import * as assets from './services/assets.js';
import * as dashboard from './services/dashboard.js';
import * as settings from './services/settings.js';
import * as backup from './services/backup.js';
import * as autoBackup from './services/auto-backup.js';
import * as processLog from './services/log.js';
import * as moneyAudit from './services/money-audit.js';
import { normalizeIdempotencyKey, idempotencyRequestHash } from './services/idempotency.js';
import * as auth from './services/auth.js';
import { commandPermissionGroups, roleCanRun } from './auth/permissions.js';

/**
 * Creates the complete accounting system bound to one local SQLite database.
 * All financial writes are transactional; all figures come from this database.
 */
export function createSystem(dbPath) {
  let db = openDatabase(dbPath);

  const api = {
    dbPath,
    get rawDb() { return db; },
    close() { db.close(); },
    reopen() { db = openDatabase(dbPath); return api; },
    withTransaction: (fn) => withTransaction(db, fn),
    health: () => ({ ok: true, journal_check: verifyAllJournalsBalanced(db) }),

    // Dashboard & settings
    getDashboard: (date) => dashboard.getDashboard(db, date),
    getSettings: () => settings.getSettings(db),
    getPublicSettings: () => settings.getPublicSettings(db),
    updateSettings: (updates) => settings.updateSettings(db, updates),
    getAccounts: (asOfDate) => settings.getAccounts(db, asOfDate),
    getJournal: (filters) => settings.getJournalEntries(db, filters),
    addSubaccount: (data) => settings.addSubaccount(db, data),
    getTrialBalance: (asOfDate) => getTrialBalance(db, asOfDate),
    getFiscalYearAsOfDate: (year) => fiscalYears.resolveFiscalYearRange(db, year).year_end,
    getCashBalance: (asOfDate) => getCashBalance(db, asOfDate),
    getRawBalance: (code, asOfDate) => getRawBalance(db, code, asOfDate),

    // Sales
    listSales: (filters) => sales.listSales(db, filters),
    createSale: (data) => sales.createSale(db, data),
    updateSale: (id, data) => sales.updateSale(db, id, data),
    voidSale: (id, reason) => sales.voidSale(db, id, reason),
    salesSummary: (filters) => sales.salesSummary(db, filters),

    // Purchases & inventory
    listPurchases: (filters) => purchases.listPurchases(db, filters),
    createPurchase: (data) => purchases.createPurchase(db, data),
    updatePurchase: (id, data) => purchases.updatePurchase(db, id, data),
    voidPurchase: (id, reason) => purchases.voidPurchase(db, id, reason),
    listInventory: () => purchases.listInventory(db),
    purchasesSummary: (filters) => purchases.purchasesSummary(db, filters),
    listCogsEntries: (filters) => cogs.listCogsEntries(db, filters),
    createCogsEntry: (data) => cogs.createCogsEntry(db, data),
    voidCogsEntry: (id, reason) => cogs.voidCogsEntry(db, id, reason),
    listWastageEntries: (filters) => wastage.listWastageEntries(db, filters),
    createWastageEntry: (data) => wastage.createWastageEntry(db, data),
    voidWastageEntry: (id, reason) => wastage.voidWastageEntry(db, id, reason),
    wastageSummary: (filters) => wastage.wastageSummary(db, filters),

    // Expenses
    listExpenses: (filters) => expenses.listExpenses(db, filters),
    createExpense: (data) => expenses.createExpense(db, data),
    updateExpense: (id, data) => expenses.updateExpense(db, id, data),
    voidExpense: (id, reason) => expenses.voidExpense(db, id, reason),
    expensesSummary: (filters) => expenses.expensesSummary(db, filters),

    // Funding
    listFunding: (filters) => funding.listFunding(db, filters),
    createFunding: (data) => funding.createFunding(db, data),
    updateFunding: (id, data) => funding.updateFunding(db, id, data),
    voidFunding: (id, reason) => funding.voidFunding(db, id, reason),
    fundingSummary: (filters) => funding.fundingSummary(db, filters),

    // Fixed assets (account 105 register)
    listAssets: (filters) => assets.listAssets(db, filters),
    createAsset: (data) => assets.createAsset(db, data),
    updateAsset: (id, data) => assets.updateAsset(db, id, data),
    voidAsset: (id, reason) => assets.voidAsset(db, id, reason),
    assetsSummary: (filters) => assets.assetsSummary(db, filters),

    // Withdrawals
    listWithdrawals: (filters) => withdrawals.listWithdrawals(db, filters),
    createWithdrawal: (data) => withdrawals.createWithdrawal(db, data),
    updateWithdrawal: (id, data) => withdrawals.updateWithdrawal(db, id, data),
    voidWithdrawal: (id, reason) => withdrawals.voidWithdrawal(db, id, reason),
    settleWithdrawal: (id, data) => withdrawals.settleWithdrawal(db, id, data),
    withdrawalsSummary: (filters) => withdrawals.withdrawalsSummary(db, filters),

    // Liabilities
    listLiabilities: (filters) => liabilities.listLiabilities(db, filters),
    createLiability: (data) => liabilities.createLiability(db, data),
    updateLiability: (id, data) => liabilities.updateLiability(db, id, data),
    voidLiability: (id, reason) => liabilities.voidLiability(db, id, reason),
    listLiabilityPayments: (liabilityId, filters) => liabilities.listLiabilityPayments(db, liabilityId, filters),
    recordLiabilityPayment: (data) => liabilities.recordLiabilityPayment(db, data),
    voidLiabilityPayment: (id, reason) => liabilities.voidLiabilityPayment(db, id, reason),
    creditorStatement: (creditor, filters) => liabilities.creditorStatement(db, creditor, filters),
    liabilitiesSummary: () => liabilities.liabilitiesSummary(db),

    // Cash
    getCashPreview: (date) => cash.getCashPreview(db, date),
    getUnclosedCashDays: (date) => cash.getUnclosedCashDays(db, date),
    closeCashSession: (data, actor = null) => cash.closeCashSession(db, data, actor),
    listCashSessions: (filters) => cash.listCashSessions(db, filters),
    listCashMovements: (filters) => cash.listCashMovements(db, filters),
    getCashStatus: (date) => cash.getCashStatus(db, date),

    // Fiscal years (annual close, separate from daily cash closing)
    listFiscalYears: (options) => fiscalYears.listFiscalYears(db, options),
    getFiscalYearClosePreview: (year, options) => fiscalYears.previewFiscalYearClose(db, year, options),
    closeFiscalYear: (data, actorId, options) => fiscalYears.closeFiscalYear(db, data, actorId, options),
    getFiscalYearOpeningBalances: (year) => fiscalYears.getFiscalYearOpeningBalances(db, year),

    // Reports
    REPORT_LIST: reports.REPORT_LIST,
    resolveDateRange: (options) => reports.resolveDateRange(options),
    getReport: (key, options) => reports.generateReport(db, key, options),
    getAllReports: (options) => reports.generateAllReports(db, options),
    getAnnualReportList: () => annualReports.getAnnualReportList(),
    getAnnualReport: (key, options) => annualReports.generateAnnualReport(db, key, options),
    getAnnualPackage: (options) => annualReports.generateAnnualPackage(db, options),
    getJournalRaw: (filters) => getJournal(db, filters),

    // Pricing analysis (analysis-only; no accounting side effects)
    listPricingAnalyses: () => pricing.listPricingAnalyses(db),
    createPricingAnalysis: (data, userId) => pricing.createPricingAnalysis(db, data, userId),
    updatePricingAnalysis: (id, data) => pricing.updatePricingAnalysis(db, id, data),
    deletePricingAnalysis: (id) => pricing.deletePricingAnalysis(db, id),

    // Backup & restore (manual + scheduled daily automatic backup)
    createBackup: (destinationPath) => backup.createBackup(db, destinationPath, dbPath),
    runScheduledBackup: (options) => autoBackup.runScheduledBackup(db, dbPath, options),
    setAutoBackupEnabled: (enabled) => autoBackup.setAutoBackupEnabled(db, Boolean(enabled)),
    getAutoBackupStatus: () => autoBackup.getAutoBackupSettings(db),
    validateBackup: (backupPath) => backup.validateBackupFile(backupPath),
    restoreBackup: (backupPath) => {
      db.close();
      try {
        const result = backup.restoreBackupFile(backupPath, dbPath);
        db = openDatabase(dbPath);
        auth.invalidateAllSessions(db);
        return result;
      } catch (error) {
        db = openDatabase(dbPath);
        throw error;
      }
    },

    // Process/error log (local diagnostics)
    listProcessLog: (filters) => processLog.listProcessLog(db, filters),
    clearProcessLog: () => processLog.clearProcessLog(db),
    logEvent: (event) => processLog.logEvent(db, event),

    // Append-only money/stock change audit trail (who changed what)
    recordMoneyChange: (entry) => moneyAudit.recordMoneyChange(db, entry),
    listMoneyAudit: (filters) => moneyAudit.listMoneyAudit(db, filters),

    // Local authentication, user administration, and security audit.
    getAuthSetupStatus: () => auth.getAuthSetupStatus(db),
    createInitialOwner: (data) => auth.createInitialOwner(db, data),
    authLogin: (data) => auth.login(db, data),
    refreshSession: (token) => auth.refreshSession(db, token),
    logout: (token) => auth.logout(db, token),
    authenticate: (token) => auth.authenticate(db, token),
    recordAuthorizationDenied: (user, command) => auth.recordAuthorizationDenied(db, user, command),
    listUsers: () => auth.listUsers(db),
    createUser: (data, actorId) => auth.createUser(db, data, actorId),
    updateUser: (data, actorId) => auth.updateUser(db, data, actorId),
    deleteUser: (userId, actorId) => auth.deleteUser(db, userId, actorId),
    changePassword: (userId, data) => auth.changePassword(db, userId, data),
    revokeUserSessions: (userId, actorId) => auth.revokeUserSessions(db, userId, actorId),
    listAuthAudit: (filters) => auth.listAuthAudit(db, filters),
    clearAuthAudit: () => auth.clearAuthAudit(db),
    invalidateAllSessions: () => auth.invalidateAllSessions(db),
  };

  return api;
}

const COMMAND_MAP = Object.freeze({
  health: (sys) => sys.health(),
  get_dashboard: (sys, p) => sys.getDashboard(p?.date),
  get_settings: (sys) => sys.getSettings(),
  get_public_settings: (sys) => sys.getPublicSettings(),
  update_settings: (sys, p) => sys.updateSettings(p),
  get_accounts: (sys, p) => sys.getAccounts(
    p?.asOfDate ?? (p?.fiscal_year ? sys.getFiscalYearAsOfDate(p.fiscal_year) : null),
  ),
  get_journal: (sys, p) => sys.getJournal(p),
  get_trial_balance: (sys, p) => sys.getTrialBalance(
    p?.asOfDate ?? (p?.fiscal_year ? sys.getFiscalYearAsOfDate(p.fiscal_year) : null),
  ),
  get_cash_balance: (sys, p) => sys.getCashBalance(p?.asOfDate),
  add_subaccount: (sys, p) => sys.addSubaccount(p),

  list_sales: (sys, p) => sys.listSales(p),
  create_sale: (sys, p) => sys.createSale(p),
  update_sale: (sys, p) => sys.updateSale(p.id, p),
  void_sale: (sys, p) => sys.voidSale(p.id, p.reason),
  sales_summary: (sys, p) => sys.salesSummary(p),

  list_purchases: (sys, p) => sys.listPurchases(p),
  create_purchase: (sys, p) => sys.createPurchase(p),
  update_purchase: (sys, p) => sys.updatePurchase(p.id, p),
  void_purchase: (sys, p) => sys.voidPurchase(p.id, p.reason),
  list_inventory: (sys) => sys.listInventory(),
  list_cogs_entries: (sys, p) => sys.listCogsEntries(p),
  create_cogs_entry: (sys, p) => sys.createCogsEntry(p),
  void_cogs_entry: (sys, p) => sys.voidCogsEntry(p.id, p.reason),
  list_wastage_entries: (sys, p) => sys.listWastageEntries(p),
  create_wastage_entry: (sys, p) => sys.createWastageEntry(p),
  void_wastage_entry: (sys, p) => sys.voidWastageEntry(p.id, p.reason),
  wastage_summary: (sys, p) => sys.wastageSummary(p),

  list_expenses: (sys, p) => sys.listExpenses(p),
  create_expense: (sys, p) => sys.createExpense(p),
  update_expense: (sys, p) => sys.updateExpense(p.id, p),
  void_expense: (sys, p) => sys.voidExpense(p.id, p.reason),

  list_funding: (sys, p) => sys.listFunding(p),
  create_funding: (sys, p) => sys.createFunding(p),
  update_funding: (sys, p) => sys.updateFunding(p.id, p),
  void_funding: (sys, p) => sys.voidFunding(p.id, p.reason),

  list_assets: (sys, p) => sys.listAssets(p),
  create_asset: (sys, p) => sys.createAsset(p),
  update_asset: (sys, p) => sys.updateAsset(p.id, p),
  void_asset: (sys, p) => sys.voidAsset(p.id, p.reason),
  assets_summary: (sys, p) => sys.assetsSummary(p),

  list_withdrawals: (sys, p) => sys.listWithdrawals(p),
  create_withdrawal: (sys, p) => sys.createWithdrawal(p),
  update_withdrawal: (sys, p) => sys.updateWithdrawal(p.id, p),
  void_withdrawal: (sys, p) => sys.voidWithdrawal(p.id, p.reason),
  settle_withdrawal: (sys, p) => sys.settleWithdrawal(p.id, p),

  list_liabilities: (sys, p) => sys.listLiabilities(p),
  create_liability: (sys, p) => sys.createLiability(p),
  update_liability: (sys, p) => sys.updateLiability(p.id, p),
  void_liability: (sys, p) => sys.voidLiability(p.id, p.reason),
  list_liability_payments: (sys, p) => sys.listLiabilityPayments(p?.liability_id, p),
  record_liability_payment: (sys, p) => sys.recordLiabilityPayment(p),
  void_liability_payment: (sys, p) => sys.voidLiabilityPayment(p.id, p.reason),
  creditor_statement: (sys, p) => sys.creditorStatement(p.creditor_name, p),

  get_cash_preview: (sys, p) => sys.getCashPreview(p?.date),
  close_cash_session: (sys, p, user) => sys.closeCashSession(p, user),
  list_cash_sessions: (sys, p) => sys.listCashSessions(p),
  list_cash_movements: (sys, p) => sys.listCashMovements(p),
  get_cash_status: (sys, p) => sys.getCashStatus(p?.date),

  list_fiscal_years: (sys, p) => sys.listFiscalYears(p),
  get_fiscal_year_close_preview: (sys, p) => sys.getFiscalYearClosePreview(p?.year),
  close_fiscal_year: (sys, p, user) => sys.closeFiscalYear(p, user?.id),
  get_fiscal_year_opening_balances: (sys, p) => sys.getFiscalYearOpeningBalances(p?.year),

  get_report_list: (sys) => sys.REPORT_LIST,
  get_report: (sys, p) => sys.getReport(p.key, p.options),
  get_all_reports: (sys, p) => sys.getAllReports(p),
  get_annual_report_list: (sys) => sys.getAnnualReportList(),
  get_annual_report: (sys, p) => sys.getAnnualReport(p.key, p.options ?? p),
  get_annual_package: (sys, p) => sys.getAnnualPackage(p),

  list_pricing_analyses: (sys) => sys.listPricingAnalyses(),
  create_pricing_analysis: (sys, p, user) => sys.createPricingAnalysis(p, user?.id),
  update_pricing_analysis: (sys, p) => sys.updatePricingAnalysis(p?.id, p),
  delete_pricing_analysis: (sys, p) => sys.deletePricingAnalysis(p?.id),

  create_backup: (sys, p) => sys.createBackup(p.destination_path),
  validate_backup: (sys, p) => sys.validateBackup(p.backup_path),
  restore_backup: (sys, p) => sys.restoreBackup(p.backup_path),
  run_scheduled_backup: (sys, p, _user, context) => sys.runScheduledBackup(
    context.internalInvocation === SCHEDULED_BACKUP_INVOCATION ? { now: p?.now, folder: p?.folder } : {},
  ),
  set_auto_backup_enabled: (sys, p) => sys.setAutoBackupEnabled(p?.enabled),
  get_auto_backup_status: (sys) => sys.getAutoBackupStatus(),

  list_process_log: (sys, p) => sys.listProcessLog(p),
  get_process_log: (sys, p) => sys.listProcessLog(p),
  clear_process_log: (sys) => sys.clearProcessLog(),

  list_money_audit: (sys, p) => sys.listMoneyAudit(p),

  auth_setup_status: (sys) => sys.getAuthSetupStatus(),
  auth_create_initial_owner: (sys, p) => sys.createInitialOwner(p),
  auth_login: (sys, p) => sys.authLogin(p),
  auth_refresh: (sys, p) => sys.refreshSession(p?.refresh_token),
  auth_logout: (sys, p) => sys.logout(p?.refresh_token),
  list_users: (sys) => sys.listUsers(),
  create_user: (sys, p, user) => sys.createUser(p, user.id),
  update_user: (sys, p, user) => sys.updateUser(p, user.id),
  delete_user: (sys, p, user) => sys.deleteUser(p.user_id, user.id),
  change_password: (sys, p, user) => sys.changePassword(user.id, p),
  revoke_user_sessions: (sys, p, user) => sys.revokeUserSessions(p.user_id, user.id),
  list_auth_audit: (sys, p) => sys.listAuthAudit(p),
  clear_auth_audit: (sys) => sys.clearAuthAudit(),
});

// Commands that are useful as operational audit events even when they succeed.
const AUDIT_SUCCESS_COMMANDS = new Set([
  'create_backup', 'restore_backup', 'run_scheduled_backup', 'set_auto_backup_enabled', 'clear_process_log',
  'clear_auth_audit', 'close_fiscal_year',
]);
// Money/stock creation commands that honour client idempotency keys. The
// dispatcher injects the authenticated actor id (internal field) so the
// service layer can scope each key to (command, actor, key) atomically.
const IDEMPOTENT_CREATE_COMMANDS = new Set([
  'create_sale', 'create_purchase', 'create_cogs_entry', 'create_wastage_entry',
  'create_expense', 'create_funding', 'create_asset', 'create_withdrawal',
  'settle_withdrawal', 'create_liability', 'record_liability_payment', 'close_cash_session',
]);
// Every financial or stock mutation: each successful execution appends an
// append-only money_audit_log row with the authenticated actor snapshot.
const MONEY_CHANGE_COMMANDS = new Map([
  ['create_sale', { type: 'sale', action: 'إنشاء عملية بيع' }],
  ['update_sale', { type: 'sale', action: 'تعديل عملية بيع' }],
  ['void_sale', { type: 'sale', action: 'إلغاء عملية بيع' }],
  ['create_purchase', { type: 'purchase', action: 'إنشاء عملية شراء' }],
  ['update_purchase', { type: 'purchase', action: 'تعديل عملية شراء' }],
  ['void_purchase', { type: 'purchase', action: 'إلغاء عملية شراء' }],
  ['create_cogs_entry', { type: 'cogs_consumption', action: 'تسجيل استهلاك مخزون (تكلفة البضاعة المباعة)' }],
  ['void_cogs_entry', { type: 'cogs_consumption', action: 'إلغاء قيد استهلاك مخزون' }],
  ['create_wastage_entry', { type: 'wastage', action: 'تسجيل هالك وفاقد' }],
  ['void_wastage_entry', { type: 'wastage', action: 'إلغاء عملية هالك وفاقد' }],
  ['create_expense', { type: 'expense', action: 'إنشاء مصروف' }],
  ['update_expense', { type: 'expense', action: 'تعديل مصروف' }],
  ['void_expense', { type: 'expense', action: 'إلغاء مصروف' }],
  ['create_funding', { type: 'funding', action: 'تسجيل تمويل' }],
  ['update_funding', { type: 'funding', action: 'تعديل تمويل' }],
  ['void_funding', { type: 'funding', action: 'إلغاء تمويل' }],
  ['create_asset', { type: 'asset', action: 'تسجيل أصل ثابت' }],
  ['update_asset', { type: 'asset', action: 'تعديل أصل ثابت' }],
  ['void_asset', { type: 'asset', action: 'إلغاء أصل ثابت' }],
  ['create_withdrawal', { type: 'withdrawal', action: 'تسجيل سحب' }],
  ['update_withdrawal', { type: 'withdrawal', action: 'تعديل سحب' }],
  ['void_withdrawal', { type: 'withdrawal', action: 'إلغاء سحب' }],
  ['settle_withdrawal', { type: 'withdrawal_settlement', action: 'تسجيل استرداد سلفة' }],
  ['create_liability', { type: 'liability', action: 'تسجيل ذمة/دين' }],
  ['update_liability', { type: 'liability', action: 'تعديل ذمة/دين' }],
  ['void_liability', { type: 'liability', action: 'إلغاء ذمة/دين' }],
  ['record_liability_payment', { type: 'liability_payment', action: 'تسجيل دفعة على ذمة' }],
  ['void_liability_payment', { type: 'liability_payment', action: 'إلغاء دفعة على ذمة' }],
  ['close_cash_session', { type: 'cash_session', action: 'إقفال اليومية النقدية' }],
  ['close_fiscal_year', { type: 'fiscal_year', action: 'إقفال السنة المالية' }],
  ['restore_backup', { type: 'backup', action: 'استعادة نسخة احتياطية' }],
]);

const MONEY_DETAIL_FIELDS = [
  'sale_date', 'purchase_date', 'expense_date', 'funding_date', 'withdrawal_date',
  'asset_date', 'debt_date', 'payment_date', 'waste_date', 'entry_date',
  'session_date', 'settlement_date', 'due_date',
  'amount', 'total_amount', 'total_cost', 'cost', 'original_amount',
  'remaining_balance', 'settled_amount', 'expected_closing_balance',
  'actual_closing_balance', 'difference', 'payment_method', 'category',
  'closing_method', 'fiscal_year', 'is_voided',
];

const MAX_REQUEST_BYTES = 200000;
const SCHEDULED_BACKUP_INVOCATION = Symbol('scheduled-backup-invocation');

function errorDetails(error) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
    message: String(message).slice(0, 500),
  };
}

function isIdempotentReplay(db, command, payload, actorId) {
  if (!IDEMPOTENT_CREATE_COMMANDS.has(command)) return false;
  let key;
  try {
    key = normalizeIdempotencyKey(payload);
  } catch {
    return false;
  }
  if (!key) return false;
  const existing = db.prepare(
    'SELECT request_hash FROM idempotency_keys WHERE command = ? AND idempotency_key = ? AND actor_user_id IS ?',
  ).get(command, key, actorId);
  if (!existing) return false;
  return existing.request_hash === idempotencyRequestHash(command, payload);
}

function summarizeMoneyChange(command, meta, result, payload) {
  const source = result && typeof result === 'object'
    ? result
    : (payload && typeof payload === 'object' ? payload : {});
  const request = payload && typeof payload === 'object' ? payload : {};
  const details = {};
  for (const field of MONEY_DETAIL_FIELDS) {
    const value = source[field] ?? request[field];
    if (typeof value === 'number' && Number.isFinite(value)) details[field] = value;
    else if (typeof value === 'boolean') details[field] = value;
    else if (typeof value === 'string' && value.length > 0 && value.length <= 120) details[field] = value;
  }
  let referenceId = null;
  if (command === 'close_fiscal_year') {
    const year = Number(
      result?.fiscal_year?.year ?? result?.year ?? request.year ?? request.fiscal_year ?? request.fiscalYear,
    );
    if (Number.isInteger(year)) referenceId = year;
  } else if (command !== 'restore_backup') {
    const candidate = Number(result?.id ?? request.id);
    if (Number.isInteger(candidate) && candidate > 0) referenceId = candidate;
  }
  if (command === 'settle_withdrawal' && Number.isInteger(Number(request.id))) {
    details.withdrawal_id = Number(request.id);
  }
  return {
    referenceType: meta.type,
    referenceId,
    summaryAr: meta.action,
    details,
  };
}

function dispatchCommand(dbPath, command, payload = {}, context = {}) {
  const sys = createSystem(dbPath);
  const safeCommand = typeof command === 'string' ? command.slice(0, 120) : '';
  try {
    const knownCommand = typeof command === 'string'
      && command.length > 0
      && command.length <= 100
      && Object.prototype.hasOwnProperty.call(COMMAND_MAP, command);
    const handler = knownCommand ? COMMAND_MAP[command] : null;
    if (!handler) {
      const err = new AppError('UNKNOWN_COMMAND', 'أمر غير معروف');
      try { sys.logEvent({ level: 'error', source: 'core', command: safeCommand, status: err.code, message_ar: err.messageAr, details: { code: err.code } }); } catch { /* ignore */ }
      throw err;
    }
    const request = payload ?? {};
    let requestBytes = 0;
    try {
      requestBytes = Buffer.byteLength(JSON.stringify(request) ?? '', 'utf8');
    } catch {
      requestBytes = Infinity;
    }
    if (requestBytes > MAX_REQUEST_BYTES) throw errors.payloadTooLarge();
    let authUser = null;
    const isPublicAuth = commandPermissionGroups.authCommands.has(command);
    const trustedScheduledBackup = command === 'run_scheduled_backup'
      && context.internalInvocation === SCHEDULED_BACKUP_INVOCATION;
    if (command === 'auth_setup_status') {
      // This response reveals only whether first-run setup is required.
    } else if (command === 'auth_create_initial_owner') {
      if (!sys.getAuthSetupStatus().needs_setup) {
        throw new AppError('OWNER_ALREADY_EXISTS', 'تم إعداد النظام مسبقاً؛ لا يمكن إنشاء مالك أول مرة أخرى');
      }
    } else if (command === 'auth_login' && sys.getAuthSetupStatus().needs_setup) {
      throw new AppError('AUTH_SETUP_REQUIRED', 'يجب إنشاء حساب المالك الأول قبل تسجيل الدخول');
    } else if (!isPublicAuth && !trustedScheduledBackup) {
      if (sys.getAuthSetupStatus().needs_setup) {
        throw new AppError('AUTH_SETUP_REQUIRED', 'يجب إنشاء حساب المالك أولاً قبل استخدام النظام');
      }
      authUser = sys.authenticate(context.accessToken);
      if (!roleCanRun(authUser.role, command)) {
        try { sys.recordAuthorizationDenied(authUser, command); } catch { /* audit is best effort */ }
        throw new AppError('PERMISSION_DENIED', 'ليس لديك صلاحية لتنفيذ هذه العملية');
      }
    }
    const requestForHandler = IDEMPOTENT_CREATE_COMMANDS.has(command) && authUser
      ? { ...request, _idem_actor_id: authUser.id }
      : request;
    const moneyMeta = authUser ? MONEY_CHANGE_COMMANDS.get(command) : null;
    let data;
    if (moneyMeta && command !== 'restore_backup') {
      // The mutation and its audit row commit or roll back as one unit:
      // if the audit insert fails, every money/stock change is undone.
      data = withTransaction(sys.rawDb, () => {
        const replay = isIdempotentReplay(sys.rawDb, command, requestForHandler, authUser.id);
        const result = handler(sys, requestForHandler, authUser, context);
        if (!replay) {
          const auditEntry = summarizeMoneyChange(command, moneyMeta, result, request);
          try {
            sys.recordMoneyChange({ actor: authUser, command, ...auditEntry });
          } catch (auditError) {
            if (auditError instanceof AppError) throw auditError;
            throw errors.moneyAuditFailed();
          }
        }
        return result;
      });
    } else {
      data = handler(sys, requestForHandler, authUser, context);
      if (moneyMeta) {
        // Backup restore replaces the database file itself, so its audit row
        // is appended to the freshly restored database after the restore.
        const auditEntry = summarizeMoneyChange(command, moneyMeta, data, request);
        try {
          sys.recordMoneyChange({ actor: authUser, command, ...auditEntry });
        } catch (auditError) {
          if (auditError instanceof AppError) throw auditError;
          throw errors.moneyAuditFailed();
        }
      }
    }
    if (AUDIT_SUCCESS_COMMANDS.has(command)) {
      try {
        sys.logEvent({
          level: 'info',
          source: 'core',
          command,
          status: 'ok',
          message_ar: `تم تنفيذ الأمر بنجاح: ${command}`,
          details: { command },
        });
      } catch { /* ignore */ }
    }
    return { ok: true, data };
  } catch (error) {
    const internal = errors.internal();
    const response = {
      ok: false,
      error: error instanceof AppError
        ? { code: error.code, message_ar: error.messageAr }
        : { code: internal.code, message_ar: internal.messageAr },
    };
    // Best-effort failure logging. Never log raw payloads (may contain paths/notes).
    try {
      sys.logEvent({
        level: 'error',
        source: 'core',
        command: safeCommand,
        status: response.error.code,
        message_ar: response.error.message_ar,
        details: errorDetails(error),
      });
    } catch { /* ignore */ }
    return response;
  } finally {
    try { sys.close(); } catch { /* ignore */ }
  }
}

export function executeCommand(dbPath, command, payload = {}, context = {}) {
  // Public request context carries authentication only; internal privilege
  // markers are never accepted from a CLI/IPC payload.
  return dispatchCommand(dbPath, command, payload, {
    accessToken: context?.accessToken,
  });
}

/** Narrow internal entry point used only by the scheduled-backup script. */
export function executeScheduledBackup(dbPath, payload = {}) {
  return dispatchCommand(dbPath, 'run_scheduled_backup', payload, {
    internalInvocation: SCHEDULED_BACKUP_INVOCATION,
  });
}

export { getSetting, setSetting };
