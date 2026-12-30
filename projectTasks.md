### Mandatory Arabic UI Requirements

The entire user interface must be in Arabic.

- All menus, buttons, labels, forms, tables, notifications, dialogs, and reports must be displayed in Arabic.
- Use full Right-to-Left (RTL) layout throughout the application.
- Arabic must be the default and primary interface language.
- Use clear, professional Arabic terminology suitable for a small business owner.
- All dates, currency values, and numerical displays must be properly formatted for Arabic users.
- Navigation must flow from right to left.
- Forms and tables must be optimized for Arabic reading.
- Do not display English technical terms in the user interface unless absolutely necessary.
- Internal code, database table names, variable names, and programming documentation may remain in English.

**Important:** I do not want an English interface with Arabic translations added afterward. I want the application designed in Arabic from the beginning, with RTL as its default layout.

The final Windows application must open directly into a fully Arabic interface. 
# Al-Zaytouna Accounting System
## Master Project Specification & Development Instructions

You are a professional software engineer specializing in accounting systems and small-business management applications.

Your task is to develop a complete, locally operated accounting system for Al-Zaytouna Pastries.

The system must be practical, simple, and accounting-accurate. It is not intended to be an unnecessarily complex enterprise accounting application.

You must understand all the requirements below before starting development and follow the approved decisions.

---

# 1. Project Information

Project Name: Al-Zaytouna Pastries

Software Name: Al-Zaytouna Accounting System

Business Type: Small pastry and pizza shop.

Ownership: Sole proprietorship, managed by one person.

Primary Currency: Israeli New Shekel (NIS).

Interface Language: Arabic, with full RTL support.

Accounting Start Date: January 1, 2026 by default; owner-editable manually in Settings (must not be later than the first recorded entry).

Target Environment: Windows Desktop.

Operating Requirements:
- Must work completely offline.
- Must not require an external server.
- Must use a local database stored on the computer.
- All data must persist after closing the application or restarting the computer.

# 2. Approved Technology Stack

Do not build the user interface using Python or create a web application that requires a browser.

Required technologies:

- Vue.js 3
- Vite
- JavaScript
- Tauri for packaging the application as a standalone Windows desktop application.
- SQLite as the local database.
- SQL for database management and queries.

Proposed Architecture:

Frontend:
Vue.js 3 + Vite

Desktop Runtime:
Tauri

Database:
SQLite

The database must be a real SQLite database, not IndexedDB or LocalStorage.

Separate the frontend, accounting logic, and database access layer.

# 3. System Philosophy

This system is designed for a small business operated by one person.

Priorities:

1. Easy daily data entry.
2. Accounting accuracy.
3. Prevention of duplicate transactions.
4. Proper integration between all accounting operations.
5. Automatic reporting.
6. Easy error review and correction.
7. Avoid unnecessary accounting complexity.

The user should interact with simple screens while the system handles accounting calculations and journal entries automatically in the background.

The user should not be required to manually enter journal entries for every transaction.

# 4. Main System Modules

## 4.1 Dashboard

Display the following information:

- Today's sales.
- Today's purchases.
- Today's expenses.
- Net cash movement.
- Expected cash balance.
- Actual cash balance.
- Total personal withdrawals.
- Total family withdrawals.
- Total funding and financial support.
- Total liabilities and debts.
- Profit and loss.
- Current month summary.

All figures must be calculated directly from the database.

## 4.2 Sales

Register daily sales transactions.

Fields:
- Date.
- Amount.
- Payment method.
- Notes.

Payment methods:
- Cash.
- Credit / On Account.

Required operations:
- Create sales transactions.
- Edit transactions.
- Delete or safely void transactions.
- View sales history.
- Calculate daily, monthly, and annual sales totals.

Accounting rules:

Cash sales increase the cash balance.

Credit sales increase Accounts Receivable and do not increase cash.

## 4.3 Purchases

IMPORTANT:

Use a purchases-based inventory system.

When registering purchases, include:

- Date.
- Item name.
- Quantity.
- Unit price.
- Total amount.
- Supplier.
- Payment method.
- Notes.

Purchases automatically increase inventory.

Cash purchases decrease the cash balance.

Credit purchases create Accounts Payable.

Do not implement complicated inventory management or individual tracking of every manufactured and sold pastry in the first release.

Provide:
- Purchase history.
- Purchase totals by date range.
- Purchase totals by item.
- Purchase totals by supplier.

## 4.4 Expenses

Register operating expenses.

Initial categories:

- Electricity.
- Firewood.
- Water.
- Cleaning.
- Maintenance.
- Transportation.
- Marketing.
- Rent.
- Gas.
- Packaging.
- Other expenses.

Fields:
- Date.
- Category.
- Amount.
- Payment method.
- Description.
- Notes.

Cash expenses decrease cash.

Credit expenses create liabilities.

Operating expenses must remain separate from inventory purchases.

## 4.5 Funding and Financial Support

This module must support recording money received by the business from different sources.

Fields:
- Date.
- Funding source.
- Amount.
- Funding type.
- Whether the amount is repayable or non-repayable.
- Notes.

Funding types:

1. Loan from a family member.
2. Financial support from family.
3. Owner capital contribution.
4. Other funding.

Example:

My brother provides the business with a loan of 100 NIS.

Accounting result:
- Increase cash by 100 NIS.
- Record a liability of 100 NIS.
- Record the funding source.

If the amount is non-repayable support, it must not be classified as a loan or sales revenue. It should be classified according to its accounting nature, such as an owner's capital contribution or non-repayable support.

Loans must never be treated as sales revenue or profit.

## 4.6 Withdrawals

This is a very important module.

Withdrawals must be divided into:

1. Owner's personal withdrawals.
2. Family withdrawals.
3. Other withdrawals.

Fields:
- Date.
- Withdrawal type.
- Amount.
- Beneficiary.
- Description.
- Notes.

Example:

The owner withdraws 50 NIS for personal use.

Record it as Owner Drawings, not as an operating expense.

Another example:

A family member takes 100 NIS from business funds.

Record it as Family Withdrawals, not as an operating expense.

These transactions must appear in separate reports.

Provide an option to record the amount as a receivable from the individual if it is an advance or a recoverable amount, rather than treating it as a permanent withdrawal.

## 4.7 Liabilities and Debts

Manage all amounts owed by the business.

Include:

- Supplier debts.
- Loans.
- Repayable funding.
- Accrued expenses.
- Other liabilities.

Fields:
- Creditor name.
- Debt type.
- Original amount.
- Amount paid.
- Remaining balance.
- Debt date.
- Due date.
- Notes.

Payments must be recorded and linked to the original liability.

Cash payments decrease cash and reduce the corresponding liability.

Provide a separate statement for each creditor.

## 4.8 Cash Management

I want a simple daily cash management system.

Display:

- Opening balance.
- Cash receipts.
- Cash payments.
- Withdrawals.
- Expected accounting balance.
- Actual cash balance.
- Difference between expected and actual balances.

Formula:

Closing Balance =
Opening Balance + Cash Receipts - Cash Payments.

Provide a daily cash closing screen.

The user enters the actual amount of cash physically available.

The system compares it with the expected accounting balance.

If a difference exists, record it and request a note explaining the difference.

Do not allow daily cash closing without displaying the reconciliation result.

## 4.9 Reports

Generate the following reports automatically:

1. Daily Sales Report.
2. Monthly Sales Report.
3. Purchases Report.
4. Expenses Report.
5. Owner Withdrawals Report.
6. Family Withdrawals Report.
7. Funding and Support Report.
8. Liabilities and Debts Report.
9. Cash Flow Report.
10. Cash Reconciliation Report.
11. Profit and Loss Statement.
12. Financial Position Report.
13. Inventory and Purchases Report.

Date filters:

- Today.
- This week.
- This month.
- This year.
- Custom date range.

Reports must be printable and exportable to CSV.

# 5. Chart of Accounts

Use the following chart of accounts as the foundation of the system.

## Assets

101 – Cash

102 – Bank

103 – Accounts Receivable

104 – Inventory

105 – Equipment

106 – Prepaid Expenses

## Liabilities

201 – Accounts Payable

202 – Loans Payable

203 – Salaries Payable

204 – Utilities Payable

## Equity

301 – Owner Capital

302 – Owner Drawings

## Revenue

401 – Sales Revenue

## Expenses

501 – Cost of Goods Sold

502 – Wages

503 – Electricity Expense

504 – Wood Fuel Expense

505 – Water Expense

506 – Packaging Expense

507 – Maintenance Expense

508 – Cleaning Supplies

509 – Transportation Expense

510 – Marketing Expense

511 – Rent Expense

512 – Gas Expense

Additional subaccounts may be added when necessary, but do not change the main accounts without a valid accounting reason.

# 6. Accounting Rules and Automatic Journal Entries

The system must automatically generate journal entries for all transactions.

Examples:

### Cash Sale of 100 NIS

Debit: Cash 100

Credit: Sales Revenue 100

### Cash Purchase of Materials for 50 NIS

Debit: Inventory 50

Credit: Cash 50

### Credit Purchase of Materials for 50 NIS

Debit: Inventory 50

Credit: Accounts Payable 50

### Loan from Brother for 100 NIS

Debit: Cash 100

Credit: Loans Payable 100

### Owner Personal Withdrawal of 30 NIS

Debit: Owner Drawings 30

Credit: Cash 30

### Cash Electricity Expense of 50 NIS

Debit: Electricity Expense 50

Credit: Cash 50

All journal entries must satisfy the accounting equation:

Total Debits = Total Credits.

Never allow unbalanced journal entries.

# 7. SQLite Database Architecture

Design a structured and scalable SQLite database.

Suggested core tables:

- accounts
- journal_entries
- journal_entry_lines
- sales
- purchases
- purchase_items
- expenses
- funding
- withdrawals
- liabilities
- liability_payments
- cash_sessions
- cash_movements
- inventory_items
- inventory_movements
- settings

Requirements:

- Primary Keys.
- Foreign Keys.
- Indexes where necessary.
- Database Transactions to ensure data integrity.
- Constraints to prevent invalid values.
- Timestamps for every transaction.
- Prevent deletion of transactions linked to accounting entries without proper accounting treatment.

There must be one unified source of truth for all financial data.

Dashboard figures and reports must always be calculated from the same underlying database.

# 8. Backup and Restore

Backup is manual, plus one scheduled daily automatic backup (approved 2026-12-30; see "New Task: Scheduled Daily Automatic Backup" at the end of this document). Cloud backups remain prohibited.

Required features:

- Create Backup button.
- Save a copy of the SQLite database.
- Allow the user to select the backup destination.
- Restore from an existing backup.
- Validate database integrity before restoring.
- Scheduled daily automatic backup at 13:00 to `C:\Backup`, keeping the last 30 days of automatic backups.

Do not implement cloud backups.

# 9. User Interface and UX

Create a professional, simple interface.

Requirements:

- Arabic language.
- Full RTL layout.
- Desktop-oriented design.
- Sidebar navigation.
- Main dashboard.
- Calm color palette.
- Clearly displayed numbers.
- Readable tables.
- Short data-entry forms.
- Fast navigation between modules.

Sidebar navigation:

1. Dashboard.
2. Sales.
3. Purchases.
4. Expenses.
5. Funding and Support.
6. Withdrawals.
7. Liabilities and Debts.
8. Cash Management.
9. Reports.
10. Chart of Accounts.
11. Settings.

# 10. Approved Configuration

These are final approved decisions and must be respected:

- Accounting start date: January 1, 2026 by default, manually editable in Settings (not after the first recorded entry).
- Currency: NIS.
- Inventory: Purchases-based only.
- Cash management: Daily balance with reconciliation.
- Backup: Manual + scheduled daily at 13:00 to `C:\Backup`, keep last 30 days; no cloud.
- Operation: Fully offline.
- Database: SQLite.
- Frontend: Vue.js.
- Desktop application: Tauri for Windows.

# 11. Important Development Rules

1. Do not build the entire application at once.
2. Start with a functional MVP.
3. Test every module before moving to the next.
4. Do not include demo data in the production database.
5. Never use hardcoded numbers instead of real calculations.
6. Editing a transaction must not create duplicate journal entries.
7. Editing or voiding a transaction must correctly update its accounting effects.
8. Use database transactions.
9. Protect data integrity.
10. Separate accounting logic from the frontend.
11. Do not add unrequested features without discussing them first.
12. Do not use internet access or external services during normal application operation.

# 12. Development Roadmap

Implement the project in the following phases.

## Phase 1: Foundation

- Initialize the project.
- Configure Vue, Vite, and Tauri.
- Configure SQLite.
- Create the Chart of Accounts.
- Implement the accounting journal engine.
- Build the Arabic interface.

## Phase 2: Core Transactions

- Sales.
- Purchases.
- Expenses.

## Phase 3: Financial Management

- Funding and Support.
- Withdrawals.
- Liabilities and Debts.

## Phase 4: Cash Management

- Cash management system.
- Daily closing.
- Cash reconciliation.

## Phase 5: Reporting

- Reports.
- Dashboard.
- Profit and Loss.
- Financial Position.

## Phase 6: Finalization

- Backup and Restore (manual + scheduled daily automatic backup).
- Comprehensive testing.
- Build a Windows installation package.

# 13. Your Immediate Task

Do not start writing the entire application in one response.

First:

1. Analyze the specifications.
2. Identify any accounting or technical conflicts.
3. Propose the project folder and file structure.
4. Design the SQLite database schema.
5. Explain how transactions connect to journal entries.
6. Define the development phases and testing strategy.

After the architecture is approved, begin implementing Phase 1.

I expect real, working project files, not just examples or theoretical code.

At the end of each phase:

- List all files created.
- Explain what has been completed.
- Explain what remains.
- Run tests.
- Do not proceed to the next phase until the current phase is verified.

**Final Objective: Build a real, locally operated accounting system for Al-Zaytouna Pastries that is easy to use for a solo business owner and accurately records money, sales, purchases, expenses, withdrawals, debts, and profits.**

---

# Additional Accounting Considerations

Pay particular attention to these two issues to prevent inaccurate profit calculations.

## 1. Inventory and Cost of Goods Sold

Using a purchases-based inventory system does not mean that all purchases should automatically become expenses in the same period.

The system must account for the remaining inventory balance when calculating Cost of Goods Sold and profit.

Since the first release does not track material consumption and production, clearly communicate the limitations of profit accuracy.

## 2. Family Withdrawals

Distinguish between:

- Money taken by family members that is not expected to be repaid.
- Money taken as an advance or loan that is expected to be recovered.

The first should be classified as an appropriate owner withdrawal or distribution, depending on the accounting structure.

The second should be recorded as Accounts Receivable.

**Development recommendation:** Start with the database architecture and accounting engine. Do not allow the agent to jump directly into frontend development. Getting the accounting foundation right is essential to avoid rebuilding the application later.

---

# Deferred Report Enhancements (To Do Later)

These are not part of the current release; discuss and approve before implementing.

1. **COGS-aware Profit & Loss:** Add material consumption/production tracking or a manual COGS entry flow, then include Cost of Goods Sold (501) in `profit_and_loss` and `financial_position` so profit reflects remaining inventory instead of the current limitation note.
2. **Sales Breakdown Report:** If item/category-level sales data is introduced, add a sales-by-item report with CSV and print support.
3. **Creditor Statement as a First-Class Report:** Expose the existing `creditor_statement` inside the Reports page with date filters, print, and CSV export.
4. **Supplier Purchases Summary:** Add an aggregated purchases-by-supplier report alongside the existing `inventory_purchases` breakdown.

---

# New Task: Scheduled Daily Automatic Backup (Approved 2026-12-30)

## Goal

Automatically save a consistent copy of the live SQLite database every day at 13:00 (1:00 PM) into `C:\Backup`, in addition to the existing manual backup. This amends the earlier "manual only" decision in Sections 8 and 10. The system must remain fully offline and local: no cloud backups and no network access.

## Approved decisions

- Schedule: daily at 13:00.
- Destination: `C:\Backup\` (create the folder if it does not exist).
- Retention: keep the last 30 days of automatic backups; manual backups are never deleted automatically.
- Trigger: Windows Task Scheduler, plus an in-app catch-up on startup if the scheduled backup was missed.

## Requirements

1. Reuse the existing backup engine — `create_backup` / `createBackup()` (`VACUUM INTO`) in `src-core/services/backup.js`, exposed in `src-core/index.js`. Do not duplicate backup logic in Rust, Vue, or the scheduler script; the scheduled job runs `node src-core/auto-backup.mjs`, which invokes the core `run_scheduled_backup` command built on `createBackup()`.
2. Automatic backup files use the distinct name pattern `zaytouna-backup-auto-YYYY-MM-DD-HHMMSS.sqlite`, so they can be told apart from manual backups. Never overwrite an existing backup file or the live database file.
3. Validate every automatic backup after creation with the existing validation (`validate_backup`: `integrity_check` must be `ok`, required tables must exist, and all journal entries must be balanced). Count the backup as successful only if validation passes; on failure, delete the partial file and record an Arabic error/status.
4. Register a Windows Task Scheduler job that runs the backup daily at 13:00 (when the user is signed in) even if the application is closed. The Settings toggle enables/disables automatic backup by registering/removing this job with fixed arguments (no shell injection). If registration fails, show an Arabic error in Settings; manual backup must keep working.
5. Catch-up: on application startup, if the scheduled time (13:00) has passed and no valid automatic backup exists for today, create one. The catch-up check must prevent duplicates — repeated launches on the same day create at most one automatic backup for that day's scheduled slot.
6. Retention pruning: after a successful validated automatic backup, delete only files matching the automatic naming pattern (`zaytouna-backup-auto-*.sqlite`) in `C:\Backup` that are older than 30 days. Never delete manual backups, the live database, or unrelated files.
7. Settings UI (Arabic, RTL): enable/disable automatic backup, show the folder (`C:\Backup`), the scheduled time (13:00), and the result of the last automatic backup (date/time, file path, success or Arabic error message). Manual Create Backup / Restore behavior is unchanged.
8. Persist the automatic-backup settings and last status in the SQLite `settings` table (enabled flag, scheduled time, folder, last automatic backup time/path/status). Do not use LocalStorage. Operation remains fully offline.
9. Failure handling: folder-creation, disk, permission, or database errors must not crash the application or corrupt the live database. Record the Arabic error and surface it the next time Settings is opened (or as an app notification).

## Acceptance tests

- Manually run the scheduled job (test override of the time): a file appears in `C:\Backup` and passes `validate_backup`.
- Close the application before 13:00 (PC on and signed in): the Task Scheduler job still creates that day's backup.
- Simulate a missed day (no automatic backup for today, current time past 13:00): opening the app creates exactly one catch-up backup; launching again the same day creates none.
- Seed an automatic backup older than 30 days next to a manual backup in `C:\Backup`: only the old automatic file is deleted.
- Validation-failure case: the partial file is not counted as a successful backup and an Arabic status is shown in Settings.
- Disable automatic backup in Settings: the Task Scheduler job is removed and no new automatic backups are created; manual backup/restore still work.
- Existing manual backup/restore flows and `npm test` still pass; add automated tests for the automatic filename pattern, the catch-up decision, and retention pruning (keeping that logic in the core layer, independent of the UI). 
