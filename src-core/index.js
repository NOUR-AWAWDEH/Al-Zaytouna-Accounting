import { openDatabase, getSetting, setSetting, withTransaction } from './db/connection.js';
import { getCashBalance, getJournal, getRawBalance, getTrialBalance, verifyAllJournalsBalanced } from './accounting/journal.js';
import { AppError } from './errors.js';
import * as sales from './services/sales.js';
import * as purchases from './services/purchases.js';
import * as cogs from './services/cogs.js';
import * as wastage from './services/wastage.js';
import * as expenses from './services/expenses.js';
import * as funding from './services/funding.js';
import * as withdrawals from './services/withdrawals.js';
import * as liabilities from './services/liabilities.js';
import * as cash from './services/cash.js';
import * as reports from './services/reports.js';
import * as dashboard from './services/dashboard.js';
import * as settings from './services/settings.js';
import * as backup from './services/backup.js';
import * as autoBackup from './services/auto-backup.js';
import * as processLog from './services/log.js';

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
    health: () => ({ ok: true, journal_check: verifyAllJournalsBalanced(db), settings: settings.getSettings(db) }),

    // Dashboard & settings
    getDashboard: (date) => dashboard.getDashboard(db, date),
    getSettings: () => settings.getSettings(db),
    updateSettings: (updates) => settings.updateSettings(db, updates),
    getAccounts: (asOfDate) => settings.getAccounts(db, asOfDate),
    getJournal: (filters) => settings.getJournalEntries(db, filters),
    addSubaccount: (data) => settings.addSubaccount(db, data),
    getTrialBalance: (asOfDate) => getTrialBalance(db, asOfDate),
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
    closeCashSession: (data) => cash.closeCashSession(db, data),
    listCashSessions: (filters) => cash.listCashSessions(db, filters),
    listCashMovements: (filters) => cash.listCashMovements(db, filters),
    getCashStatus: (date) => cash.getCashStatus(db, date),

    // Reports
    REPORT_LIST: reports.REPORT_LIST,
    resolveDateRange: (options) => reports.resolveDateRange(options),
    getReport: (key, options) => reports.generateReport(db, key, options),
    getAllReports: (options) => reports.generateAllReports(db, options),
    getJournalRaw: (filters) => getJournal(db, filters),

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
  };

  return api;
}

const COMMAND_MAP = Object.freeze({
  health: (sys) => sys.health(),
  get_dashboard: (sys, p) => sys.getDashboard(p?.date),
  get_settings: (sys) => sys.getSettings(),
  update_settings: (sys, p) => sys.updateSettings(p),
  get_accounts: (sys, p) => sys.getAccounts(p?.asOfDate),
  get_journal: (sys, p) => sys.getJournal(p),
  get_trial_balance: (sys, p) => sys.getTrialBalance(p?.asOfDate),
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
  close_cash_session: (sys, p) => sys.closeCashSession(p),
  list_cash_sessions: (sys, p) => sys.listCashSessions(p),
  list_cash_movements: (sys, p) => sys.listCashMovements(p),
  get_cash_status: (sys, p) => sys.getCashStatus(p?.date),

  get_report_list: (sys) => sys.REPORT_LIST,
  get_report: (sys, p) => sys.getReport(p.key, p.options),
  get_all_reports: (sys, p) => sys.getAllReports(p),

  create_backup: (sys, p) => sys.createBackup(p.destination_path),
  validate_backup: (sys, p) => sys.validateBackup(p.backup_path),
  restore_backup: (sys, p) => sys.restoreBackup(p.backup_path),
  run_scheduled_backup: (sys, p) => sys.runScheduledBackup({ now: p?.now, folder: p?.folder }),
  set_auto_backup_enabled: (sys, p) => sys.setAutoBackupEnabled(p?.enabled),
  get_auto_backup_status: (sys) => sys.getAutoBackupStatus(),

  list_process_log: (sys, p) => sys.listProcessLog(p),
  get_process_log: (sys, p) => sys.listProcessLog(p),
  clear_process_log: (sys) => sys.clearProcessLog(),
});

// Commands that are useful as operational audit events even when they succeed.
const AUDIT_SUCCESS_COMMANDS = new Set([
  'create_backup', 'restore_backup', 'run_scheduled_backup', 'set_auto_backup_enabled', 'clear_process_log',
]);

function errorDetails(error) {
  return {
    code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
    message: error instanceof Error ? error.message : String(error),
  };
}

export function executeCommand(dbPath, command, payload = {}) {
  const sys = createSystem(dbPath);
  try {
    const handler = COMMAND_MAP[command];
    if (!handler) {
      const err = new AppError('UNKNOWN_COMMAND', `أمر غير معروف: ${command}`);
      try { sys.logEvent({ level: 'error', source: 'core', command: String(command ?? ''), status: err.code, message_ar: err.messageAr, details: { command } }); } catch { /* ignore */ }
      throw err;
    }
    const data = handler(sys, payload ?? {});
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
    const response = {
      ok: false,
      error: {
        code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
        message_ar: error instanceof AppError ? error.messageAr : `حدث خطأ داخلي: ${error.message}`,
      },
    };
    // Best-effort failure logging. Never log raw payloads (may contain paths/notes).
    try {
      sys.logEvent({
        level: 'error',
        source: 'core',
        command: String(command ?? ''),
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

export { getSetting, setSetting };
