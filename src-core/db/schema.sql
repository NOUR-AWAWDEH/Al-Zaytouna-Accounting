-- Al-Zaytouna Accounting System — SQLite Schema
-- All monetary amounts are stored as integer agorots (1 NIS = 100 agorots).
-- Dates are ISO 8601 (YYYY-MM-DD). Timestamps are UTC ISO 8601.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
  parent_code TEXT REFERENCES accounts(code) ON DELETE RESTRICT,
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id INTEGER NOT NULL,
  description TEXT NOT NULL,
  total_debit INTEGER NOT NULL CHECK (total_debit >= 0),
  total_credit INTEGER NOT NULL CHECK (total_credit >= 0),
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  voided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (total_debit = total_credit)
);

-- Prevents duplicate journal entries for the same transaction while still
-- allowing a voided entry to be replaced by a corrected one.
CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_active_ref
  ON journal_entries(reference_type, reference_id)
  WHERE is_voided = 0;

CREATE INDEX IF NOT EXISTS idx_journal_date ON journal_entries(entry_date, is_voided);
CREATE INDEX IF NOT EXISTS idx_journal_ref ON journal_entries(reference_type, reference_id);

CREATE TABLE IF NOT EXISTS journal_entry_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  account_code TEXT NOT NULL REFERENCES accounts(code) ON DELETE RESTRICT,
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  memo TEXT NOT NULL DEFAULT '',
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);

CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_entry_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_entry_lines(account_code);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_date TEXT NOT NULL,
  product_name TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'credit')),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date, is_voided);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_date TEXT NOT NULL,
  supplier TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'credit')),
  total_amount INTEGER NOT NULL CHECK (total_amount > 0),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(purchase_date, is_voided);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE RESTRICT,
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  line_total INTEGER NOT NULL CHECK (line_total > 0)
);
CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  quantity REAL NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  average_cost INTEGER NOT NULL DEFAULT 0 CHECK (average_cost >= 0),
  total_value INTEGER NOT NULL DEFAULT 0 CHECK (total_value >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS cogs_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  total_cost INTEGER NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS cogs_entry_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cogs_entry_id INTEGER NOT NULL REFERENCES cogs_entries(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  total_cost INTEGER NOT NULL CHECK (total_cost >= 0)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  purchase_item_id INTEGER REFERENCES purchase_items(id) ON DELETE SET NULL,
  cogs_entry_id INTEGER REFERENCES cogs_entries(id) ON DELETE RESTRICT,
  wastage_entry_id INTEGER REFERENCES wastage_entries(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('purchase_in', 'consumption', 'wastage', 'adjustment')),
  quantity REAL NOT NULL,
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  total_cost INTEGER NOT NULL CHECK (total_cost >= 0),
  movement_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_date ON inventory_movements(movement_date);

-- Wastage (الهالك والفاقد): lost dough and bad-quality/spoiled finished bread.
-- total_cost is the journaled amount (Dr 514 / Cr 104) for inventory-linked
-- lines; estimated_total is reporting-only for finished products whose
-- ingredient cost was already counted through COGS consumption.
CREATE TABLE IF NOT EXISTS wastage_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  waste_date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'dough_loss', 'bad_quality', 'burnt', 'spoiled', 'other'
  )),
  total_cost INTEGER NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  estimated_total INTEGER NOT NULL DEFAULT 0 CHECK (estimated_total >= 0),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_wastage_date ON wastage_entries(waste_date, is_voided);

CREATE TABLE IF NOT EXISTS wastage_entry_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wastage_entry_id INTEGER NOT NULL REFERENCES wastage_entries(id) ON DELETE RESTRICT,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE RESTRICT,
  item_name TEXT NOT NULL,
  unit_name TEXT NOT NULL DEFAULT '',
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_cost INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  total_cost INTEGER NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  estimated_unit_cost INTEGER NOT NULL DEFAULT 0 CHECK (estimated_unit_cost >= 0)
);
CREATE INDEX IF NOT EXISTS idx_wastage_lines_entry ON wastage_entry_lines(wastage_entry_id);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'electricity', 'firewood', 'water', 'cleaning', 'maintenance',
    'transportation', 'marketing', 'rent', 'gas', 'packaging', 'salaries', 'other'
  )),
  amount INTEGER NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'credit')),
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date, is_voided);

CREATE TABLE IF NOT EXISTS funding (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  funding_date TEXT NOT NULL,
  source_name TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  funding_type TEXT NOT NULL CHECK (funding_type IN (
    'family_loan', 'family_support', 'owner_capital', 'other_loan', 'other_support'
  )),
  repayable INTEGER NOT NULL CHECK (repayable IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_funding_date ON funding(funding_date, is_voided);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  withdrawal_date TEXT NOT NULL,
  withdrawal_type TEXT NOT NULL CHECK (withdrawal_type IN ('owner_personal', 'family', 'other')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  beneficiary TEXT NOT NULL DEFAULT '',
  recoverable INTEGER NOT NULL DEFAULT 0 CHECK (recoverable IN (0, 1)),
  settled_amount INTEGER NOT NULL DEFAULT 0 CHECK (settled_amount >= 0),
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (settled_amount <= amount)
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_date ON withdrawals(withdrawal_date, is_voided);

CREATE TABLE IF NOT EXISTS withdrawal_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  withdrawal_id INTEGER NOT NULL REFERENCES withdrawals(id) ON DELETE RESTRICT,
  settlement_date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS liabilities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  creditor_name TEXT NOT NULL,
  debt_type TEXT NOT NULL CHECK (debt_type IN (
    'supplier', 'loan', 'repayable_funding', 'accrued_expense', 'other'
  )),
  account_code TEXT NOT NULL REFERENCES accounts(code) ON DELETE RESTRICT,
  debit_account_code TEXT NOT NULL REFERENCES accounts(code) ON DELETE RESTRICT,
  original_amount INTEGER NOT NULL CHECK (original_amount > 0),
  amount_paid INTEGER NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  remaining_balance INTEGER NOT NULL CHECK (remaining_balance >= 0),
  debt_date TEXT NOT NULL,
  due_date TEXT,
  notes TEXT NOT NULL DEFAULT '',
  source_type TEXT,
  source_id INTEGER,
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (original_amount = amount_paid + remaining_balance)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_liability_active_source
  ON liabilities(source_type, source_id)
  WHERE is_voided = 0 AND source_type IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_liabilities_creditor ON liabilities(creditor_name, is_voided);

CREATE TABLE IF NOT EXISTS liability_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  liability_id INTEGER NOT NULL REFERENCES liabilities(id) ON DELETE RESTRICT,
  payment_date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank')),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_liability_payments_liability ON liability_payments(liability_id, is_voided);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_date TEXT NOT NULL UNIQUE,
  opening_balance INTEGER NOT NULL CHECK (opening_balance >= 0),
  cash_receipts INTEGER NOT NULL CHECK (cash_receipts >= 0),
  cash_payments INTEGER NOT NULL CHECK (cash_payments >= 0),
  withdrawals INTEGER NOT NULL CHECK (withdrawals >= 0),
  -- Expected balance may be negative when payments exceed receipts (overdrawn day).
  expected_closing_balance INTEGER NOT NULL,
  -- Effective closing balance used as the next day's opening: the counted
  -- cash for actual/combined closes, the derived estimate for derived closes
  -- (nullable counted figure is kept separately so a calculated balance is
  -- never presented as physically counted cash).
  actual_closing_balance INTEGER,
  actual_counted_balance INTEGER CHECK (actual_counted_balance IS NULL OR actual_counted_balance >= 0),
  derived_balance INTEGER,
  closing_method TEXT NOT NULL DEFAULT 'actual' CHECK (closing_method IN ('actual', 'derived', 'combined')),
  closing_status TEXT NOT NULL DEFAULT 'closed' CHECK (closing_status IN ('closed', 'derived_unverified')),
  actual_source TEXT NOT NULL DEFAULT 'counted' CHECK (actual_source IN ('counted', 'derived')),
  is_late INTEGER NOT NULL DEFAULT 0 CHECK (is_late IN (0, 1)),
  difference INTEGER NOT NULL,
  difference_note TEXT NOT NULL DEFAULT '',
  is_reconciled INTEGER NOT NULL DEFAULT 1 CHECK (is_reconciled IN (0, 1)),
  closed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TRIGGER IF NOT EXISTS trg_cash_difference_note
BEFORE INSERT ON cash_sessions
WHEN NEW.difference != 0 AND length(trim(NEW.difference_note)) = 0
BEGIN
  SELECT RAISE(ABORT, 'CASH_DIFFERENCE_NOTE_REQUIRED');
END;

-- Derived single source of truth for all cash movements, computed from
-- balanced, non-voided journal lines on account 101 (Cash).
CREATE VIEW IF NOT EXISTS cash_movements AS
SELECT
  je.id AS entry_id,
  je.entry_date,
  je.reference_type,
  je.reference_id,
  je.description,
  CASE WHEN jl.debit > 0 THEN 'in' ELSE 'out' END AS direction,
  CASE WHEN jl.debit > 0 THEN jl.debit ELSE jl.credit END AS amount,
  jl.memo,
  je.created_at
FROM journal_entry_lines jl
JOIN journal_entries je ON je.id = jl.entry_id
WHERE je.is_voided = 0 AND jl.account_code = '101';
-- Process/error log: records failed operations and important system events.
-- Kept local (offline). No secrets or full payload dumps should be stored.
CREATE TABLE IF NOT EXISTS process_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'error')),
  source TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER,
  status TEXT NOT NULL DEFAULT '',
  message_ar TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_process_log_time ON process_log(occurred_at);
CREATE INDEX IF NOT EXISTS idx_process_log_level ON process_log(level, occurred_at);

-- Local multi-user authentication. Password hashes and refresh-token hashes
-- only; signing keys and raw refresh tokens never belong in SQLite.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_version INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL CHECK (role IN ('owner', 'accountant', 'read_only')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until TEXT,
  auth_version INTEGER NOT NULL DEFAULT 0 CHECK (auth_version >= 0),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  family_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id, revoked_at);

CREATE TABLE IF NOT EXISTS auth_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  success INTEGER NOT NULL CHECK (success IN (0, 1)),
  status TEXT NOT NULL DEFAULT '',
  message_ar TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_auth_audit_time ON auth_audit_log(occurred_at, id);
CREATE INDEX IF NOT EXISTS idx_auth_audit_user ON auth_audit_log(user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_auth_audit_event ON auth_audit_log(event_type, occurred_at);

-- Fiscal years: one row per accounting year, with a separate annual close lock
-- (independent from daily cash PERIOD_CLOSED). A closed year may have no
-- closing journal when there was no revenue/expense activity.
CREATE TABLE IF NOT EXISTS fiscal_years (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL UNIQUE CHECK (year BETWEEN 1900 AND 9999),
  year_start TEXT NOT NULL,
  year_end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at TEXT,
  closed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closing_journal_entry_id INTEGER REFERENCES journal_entries(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (year_start <= year_end),
  CHECK (status = 'open' OR closed_at IS NOT NULL),
  CHECK (
    status = 'closed' OR (
      closed_at IS NULL AND closed_by_user_id IS NULL AND closing_journal_entry_id IS NULL
    )
  )
);
CREATE INDEX IF NOT EXISTS idx_fiscal_years_status ON fiscal_years(status, year_end);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_year_closing_journal
  ON fiscal_years(closing_journal_entry_id)
  WHERE closing_journal_entry_id IS NOT NULL;

-- Pricing analysis: standalone, analysis-only scenarios. Never referenced by
-- accounting tables and never posts journal entries or inventory movements.
CREATE TABLE IF NOT EXISTS pricing_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_name TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
  selling_price_agorots INTEGER NOT NULL CHECK (selling_price_agorots > 0),
  material_cost_agorots INTEGER NOT NULL CHECK (material_cost_agorots >= 0),
  material_cost_units INTEGER NOT NULL DEFAULT 0 CHECK (material_cost_units >= 0),
  ingredients_json TEXT NOT NULL DEFAULT '[]',
  batch_yield INTEGER NOT NULL DEFAULT 1 CHECK (batch_yield >= 1),
  packaging_cost_units INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cost_units >= 0),
  target_percentage_bp INTEGER NOT NULL DEFAULT 3000 CHECK (target_percentage_bp BETWEEN 1 AND 10000),
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_pricing_analyses_created
  ON pricing_analyses(created_at DESC, id DESC);

-- Fixed assets register (account 105). Equipment purchases and in-kind owner
-- contributions are recorded here instead of purchases (inventory 104) or
-- expenses, so the register total always ties to the 105 ledger balance.
CREATE TABLE IF NOT EXISTS fixed_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_date TEXT NOT NULL,
  asset_name TEXT NOT NULL CHECK (length(trim(asset_name)) > 0),
  supplier TEXT NOT NULL DEFAULT '',
  cost INTEGER NOT NULL CHECK (cost > 0),
  acquisition_type TEXT NOT NULL CHECK (acquisition_type IN (
    'cash_purchase', 'credit_purchase', 'owner_contribution'
  )),
  notes TEXT NOT NULL DEFAULT '',
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_fixed_assets_date ON fixed_assets(asset_date, is_voided);

-- Idempotency keys for money/stock creation commands (Step 3). One row per
-- completed client intent; retries with the same key return the original
-- record instead of creating a duplicate. The request hash binds the key
-- to its exact payload so reuse with a different payload is rejected.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  command TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  reference_type TEXT,
  reference_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_idempotency_actor_command_key
  ON idempotency_keys(command, actor_user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_idempotency_ref
  ON idempotency_keys(reference_type, reference_id);

-- Money/stock change audit trail: records who made each financial or stock
-- mutation and which record was affected. Actor details are snapshotted so
-- the trail stays readable even if a user is later renamed or deleted.
-- Append-only: triggers reject UPDATE and DELETE; there is no clear command.
CREATE TABLE IF NOT EXISTS money_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_username TEXT NOT NULL DEFAULT '',
  actor_display_name TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER,
  status TEXT NOT NULL DEFAULT 'ok',
  summary_ar TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_money_audit_time ON money_audit_log(occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_money_audit_actor ON money_audit_log(actor_user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_money_audit_ref ON money_audit_log(reference_type, reference_id);
CREATE TRIGGER IF NOT EXISTS trg_money_audit_no_update
BEFORE UPDATE ON money_audit_log
WHEN NOT (
  -- The only permitted update is the FK ON DELETE SET NULL action when a
  -- user is deleted: it clears the link but keeps every audit snapshot field
  -- and every other column unchanged.
  OLD.actor_user_id IS NOT NULL
  AND NEW.actor_user_id IS NULL
  AND NEW.id IS OLD.id
  AND NEW.occurred_at IS OLD.occurred_at
  AND NEW.actor_username IS OLD.actor_username
  AND NEW.actor_display_name IS OLD.actor_display_name
  AND NEW.actor_role IS OLD.actor_role
  AND NEW.command IS OLD.command
  AND NEW.reference_type IS OLD.reference_type
  AND NEW.reference_id IS OLD.reference_id
  AND NEW.status IS OLD.status
  AND NEW.summary_ar IS OLD.summary_ar
  AND NEW.details_json IS OLD.details_json
)
BEGIN
  SELECT RAISE(ABORT, 'MONEY_AUDIT_APPEND_ONLY');
END;
CREATE TRIGGER IF NOT EXISTS trg_money_audit_no_delete
BEFORE DELETE ON money_audit_log
BEGIN
  SELECT RAISE(ABORT, 'MONEY_AUDIT_APPEND_ONLY');
END;
