export const ROLE = Object.freeze({
  OWNER: 'owner',
  ACCOUNTANT: 'accountant',
  READ_ONLY: 'read_only',
});

export const ROLE_LABELS = Object.freeze({
  [ROLE.OWNER]: 'المالك',
  [ROLE.ACCOUNTANT]: 'المحاسب',
  [ROLE.READ_ONLY]: 'مستخدم للقراءة',
});

const OWNER_ONLY = new Set([
  'get_settings', 'update_settings', 'add_subaccount',
  'create_backup', 'validate_backup', 'restore_backup', 'run_scheduled_backup',
  'set_auto_backup_enabled', 'get_auto_backup_status',
  'list_process_log', 'get_process_log', 'clear_process_log',
  'list_money_audit',
  'list_users', 'create_user', 'update_user', 'delete_user', 'revoke_user_sessions',
  'list_auth_audit', 'clear_auth_audit',
  'close_fiscal_year',
]);

const READ_ONLY = new Set([
  'health', 'get_dashboard', 'get_accounts', 'get_trial_balance',
  'get_journal', 'get_public_settings',
  'list_fiscal_years', 'get_fiscal_year_close_preview', 'get_fiscal_year_opening_balances',
  'get_report_list', 'get_report', 'get_all_reports',
  'get_annual_report_list', 'get_annual_report', 'get_annual_package',
  'list_pricing_analyses',
  'list_assets', 'assets_summary',
]);

const ACCOUNTANT_READ = new Set([
  'get_cash_balance', 'creditor_statement',
  'list_sales', 'sales_summary',
  'list_purchases', 'purchases_summary', 'list_inventory', 'list_cogs_entries', 'list_wastage_entries', 'wastage_summary',
  'list_expenses', 'expenses_summary', 'list_funding', 'funding_summary',
  'list_withdrawals', 'withdrawals_summary', 'list_liabilities', 'list_liability_payments', 'liabilities_summary',
  'get_cash_preview', 'list_cash_sessions', 'list_cash_movements', 'get_cash_status',
]);

const ACCOUNTANT_WRITE = new Set([
  'create_sale', 'update_sale', 'void_sale',
  'create_purchase', 'update_purchase', 'void_purchase', 'create_cogs_entry', 'void_cogs_entry',
  'create_wastage_entry', 'void_wastage_entry',
  'create_expense', 'update_expense', 'void_expense',
  'create_funding', 'update_funding', 'void_funding',
  'create_asset', 'update_asset', 'void_asset',
  'create_withdrawal', 'update_withdrawal', 'void_withdrawal', 'settle_withdrawal',
  'create_liability', 'update_liability', 'void_liability', 'record_liability_payment', 'void_liability_payment',
  'close_cash_session',
  'create_pricing_analysis', 'update_pricing_analysis', 'delete_pricing_analysis',
]);

const KNOWN_PROTECTED_COMMANDS = new Set([
  ...OWNER_ONLY,
  ...READ_ONLY,
  ...ACCOUNTANT_READ,
  ...ACCOUNTANT_WRITE,
  'change_password',
]);

const AUTH_COMMANDS = new Set([
  'auth_setup_status', 'auth_create_initial_owner', 'auth_login', 'auth_refresh', 'auth_logout',
]);

export const commandPermissionGroups = Object.freeze({
  ownerOnly: OWNER_ONLY,
  readOnly: READ_ONLY,
  accountantRead: ACCOUNTANT_READ,
  accountantWrite: ACCOUNTANT_WRITE,
  authCommands: AUTH_COMMANDS,
});

export function roleCanRun(role, command) {
  if (!KNOWN_PROTECTED_COMMANDS.has(command)) return false;
  if (role === ROLE.OWNER) return true;
  if (OWNER_ONLY.has(command) || AUTH_COMMANDS.has(command)) return false;
  if (command === 'change_password') return [ROLE.ACCOUNTANT, ROLE.READ_ONLY].includes(role);
  if (role === ROLE.READ_ONLY) return READ_ONLY.has(command);
  if (role === ROLE.ACCOUNTANT) {
    return READ_ONLY.has(command) || ACCOUNTANT_READ.has(command) || ACCOUNTANT_WRITE.has(command);
  }
  return false;
}

export function visiblePermissions(role) {
  return {
    role,
    canManageUsers: role === ROLE.OWNER,
    canManageSettings: role === ROLE.OWNER,
    canViewSecurityAudit: role === ROLE.OWNER,
    canViewMoneyAudit: role === ROLE.OWNER,
    canWriteAccounting: role === ROLE.OWNER || role === ROLE.ACCOUNTANT,
    canCloseCash: role === ROLE.OWNER || role === ROLE.ACCOUNTANT,
    canCloseFiscalYear: role === ROLE.OWNER,
  };
}
