// Chart of accounts — main accounts are fixed by projectTasks.md section 5.
// Additional accounts are clearly marked as approved subaccounts needed by
// the specified modules (family withdrawals, recoverable advances, support,
// cash reconciliation differences, other expenses).

export const ACCOUNTS = [
  // Assets
  { code: '101', name_ar: 'النقدية', name_en: 'Cash', type: 'asset', parent_code: null },
  { code: '102', name_ar: 'البنك', name_en: 'Bank', type: 'asset', parent_code: null },
  { code: '103', name_ar: 'ذمم العملاء المدينة', name_en: 'Accounts Receivable', type: 'asset', parent_code: null },
  { code: '1031', name_ar: 'سلف العائلة المستردة', name_en: 'Family Advances Receivable', type: 'asset', parent_code: '103', is_subaccount: true },
  { code: '104', name_ar: 'المخزون', name_en: 'Inventory', type: 'asset', parent_code: null },
  { code: '105', name_ar: 'المعدات', name_en: 'Equipment', type: 'asset', parent_code: null },
  { code: '106', name_ar: 'مصروفات مدفوعة مقدماً', name_en: 'Prepaid Expenses', type: 'asset', parent_code: null },

  // Liabilities
  { code: '201', name_ar: 'ذمم الموردين الدائنة', name_en: 'Accounts Payable', type: 'liability', parent_code: null },
  { code: '2011', name_ar: 'مصروفات مستحقة', name_en: 'Accrued Expenses', type: 'liability', parent_code: '201', is_subaccount: true },
  { code: '2012', name_ar: 'التزامات أخرى', name_en: 'Other Liabilities', type: 'liability', parent_code: '201', is_subaccount: true },
  { code: '202', name_ar: 'القروض المستحقة', name_en: 'Loans Payable', type: 'liability', parent_code: null },
  { code: '203', name_ar: 'رواتب مستحقة', name_en: 'Salaries Payable', type: 'liability', parent_code: null },
  { code: '204', name_ar: 'فواتير مستحقة', name_en: 'Utilities Payable', type: 'liability', parent_code: null },

  // Equity
  { code: '301', name_ar: 'رأس مال المالك', name_en: 'Owner Capital', type: 'equity', parent_code: null },
  { code: '302', name_ar: 'سحوبات المالك', name_en: 'Owner Drawings', type: 'equity', parent_code: null },
  { code: '3021', name_ar: 'سحوبات العائلة', name_en: 'Family Withdrawals', type: 'equity', parent_code: '302', is_subaccount: true },
  { code: '3022', name_ar: 'سحوبات أخرى', name_en: 'Other Withdrawals', type: 'equity', parent_code: '302', is_subaccount: true },
  { code: '303', name_ar: 'أرباح سنوات سابقة', name_en: 'Retained Earnings', type: 'equity', parent_code: null },

  // Revenue
  { code: '401', name_ar: 'إيرادات المبيعات', name_en: 'Sales Revenue', type: 'revenue', parent_code: null },
  { code: '402', name_ar: 'دعم غير قابل للرد وإيرادات أخرى', name_en: 'Non-repayable Support & Other Income', type: 'revenue', parent_code: null, is_subaccount: true },

  // Expenses
  { code: '501', name_ar: 'تكلفة البضاعة المباعة', name_en: 'Cost of Goods Sold', type: 'expense', parent_code: null },
  { code: '502', name_ar: 'الأجور', name_en: 'Wages', type: 'expense', parent_code: null },
  { code: '503', name_ar: 'مصروف الكهرباء', name_en: 'Electricity Expense', type: 'expense', parent_code: null },
  { code: '504', name_ar: 'مصروف الحطب', name_en: 'Wood Fuel Expense', type: 'expense', parent_code: null },
  { code: '505', name_ar: 'مصروف المياه', name_en: 'Water Expense', type: 'expense', parent_code: null },
  { code: '506', name_ar: 'مصروف التغليف', name_en: 'Packaging Expense', type: 'expense', parent_code: null },
  { code: '507', name_ar: 'مصروف الصيانة', name_en: 'Maintenance Expense', type: 'expense', parent_code: null },
  { code: '508', name_ar: 'مستلزمات التنظيف', name_en: 'Cleaning Supplies', type: 'expense', parent_code: null },
  { code: '509', name_ar: 'مصروف النقل', name_en: 'Transportation Expense', type: 'expense', parent_code: null },
  { code: '510', name_ar: 'مصروف التسويق', name_en: 'Marketing Expense', type: 'expense', parent_code: null },
  { code: '511', name_ar: 'مصروف الإيجار', name_en: 'Rent Expense', type: 'expense', parent_code: null },
  { code: '512', name_ar: 'مصروف الغاز', name_en: 'Gas Expense', type: 'expense', parent_code: null },
  { code: '513', name_ar: 'مصروفات أخرى', name_en: 'Other Expenses', type: 'expense', parent_code: null, is_subaccount: true },
  { code: '5131', name_ar: 'فرق التسوية النقدية', name_en: 'Cash Reconciliation Shortage', type: 'expense', parent_code: '513', is_subaccount: true },
  { code: '514', name_ar: 'مصروف الهالك والفاقد', name_en: 'Wastage Expense', type: 'expense', parent_code: null, is_subaccount: true },
];

export const ACCOUNT = Object.freeze(
  Object.fromEntries(ACCOUNTS.map((a) => [a.name_en.replace(/[^A-Za-z]/g, ''), a.code]))
);

export const CODE = Object.freeze({
  CASH: '101',
  BANK: '102',
  RECEIVABLE: '103',
  FAMILY_ADVANCES: '1031',
  INVENTORY: '104',
  EQUIPMENT: '105',
  PREPAID: '106',
  PAYABLE: '201',
  ACCRUED_EXPENSE: '2011',
  OTHER_LIABILITY: '2012',
  LOANS_PAYABLE: '202',
  SALARIES_PAYABLE: '203',
  UTILITIES_PAYABLE: '204',
  OWNER_CAPITAL: '301',
  OWNER_DRAWINGS: '302',
  FAMILY_WITHDRAWALS: '3021',
  OTHER_WITHDRAWALS: '3022',
  RETAINED_EARNINGS: '303',
  SALES_REVENUE: '401',
  OTHER_INCOME: '402',
  COGS: '501',
  WAGES: '502',
  ELECTRICITY: '503',
  WOOD_FUEL: '504',
  WATER: '505',
  PACKAGING: '506',
  MAINTENANCE: '507',
  CLEANING: '508',
  TRANSPORTATION: '509',
  MARKETING: '510',
  RENT: '511',
  GAS: '512',
  OTHER_EXPENSE: '513',
  CASH_SHORTAGE: '5131',
  WASTAGE: '514',
});

export const WASTAGE_CATEGORY_AR = Object.freeze({
  dough_loss: 'فقدان / تلف عجين',
  bad_quality: 'خبز رديء الجودة أو تالف',
  burnt: 'احتراق',
  spoiled: 'تلف أو انتهاء صلاحية',
  other: 'سبب آخر',
});

export const EXPENSE_CATEGORY_ACCOUNT = Object.freeze({
  salaries: CODE.WAGES,
  electricity: CODE.ELECTRICITY,
  firewood: CODE.WOOD_FUEL,
  water: CODE.WATER,
  cleaning: CODE.CLEANING,
  maintenance: CODE.MAINTENANCE,
  transportation: CODE.TRANSPORTATION,
  marketing: CODE.MARKETING,
  rent: CODE.RENT,
  gas: CODE.GAS,
  packaging: CODE.PACKAGING,
  other: CODE.OTHER_EXPENSE,
});

export const EXPENSE_CATEGORY_AR = Object.freeze({
  salaries: 'الرواتب والأجور',
  electricity: 'الكهرباء',
  firewood: 'الحطب',
  water: 'المياه',
  cleaning: 'التنظيف',
  maintenance: 'الصيانة',
  transportation: 'النقل',
  marketing: 'التسويق',
  rent: 'الإيجار',
  gas: 'الغاز',
  packaging: 'التغليف',
  other: 'مصروفات أخرى',
});

export const DEFAULT_SETTINGS = Object.freeze({
  accounting_start_date: '2026-01-01',
  currency: 'ILS',
  business_name: 'الزيتونة للمعجنات',
  software_name: 'نظام الزيتونة المحاسبي',
  language: 'ar',
  rtl: '1',
  auto_backup_enabled: '0',
  auto_backup_time: '13:00',
  auto_backup_folder: 'C:\\Backup',
  auto_backup_retention_days: '30',
  last_auto_backup_at: '',
  last_auto_backup_path: '',
  last_auto_backup_status: '',
  last_auto_backup_error_ar: '',
  schema_version: '1',
});
