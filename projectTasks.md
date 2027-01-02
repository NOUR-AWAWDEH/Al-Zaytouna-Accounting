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
- Today's wastage (الهالك والفاقد) and total wastage.
- Profit and loss.
- Current month summary.

All figures must be calculated directly from the database.

## 4.2 Sales

Register daily sales transactions.

Fields:
- Date.
- Product name (optional; added 2026-12-31 as `sales.product_name`).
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

## 4.4 Wastage (الهالك والفاقد)

Register stock lost or spoiled during daily work — e.g. dough lost or spoiled before/during baking, and finished bread/pastries of bad quality, burnt, or otherwise unsellable.

Fields:
- Date.
- Wastage category (سبب الهالك): lost/spoiled dough (عجين), bad-quality bread (خبز رديء الجودة), burnt (احتراق), spoiled/expired (تلف أو انتهاء صلاحية), other (سبب آخر).
- Lines: item name, quantity, unit (كغ، قطعة، …), notes.

Each line is one of two kinds:

1. **From inventory** (flour, dough kept as an inventory item, cheese, …): select the inventory item; quantity must not exceed the available stock; cost is calculated at the item's weighted average purchase cost. The stock leaves inventory and the loss is expensed: Debit Wastage Expense (514) / Credit Inventory (104). No cash effect.
2. **Finished product not held in inventory** (baked bread/pastries): free-text item name plus quantity and unit; an optional estimated unit cost may be recorded for reporting only (قيمة تقديرية — it never posts to the journals). Its ingredient cost is already counted when the dough/materials are consumed (account 501), so recording it again would double-count the loss. Quantity-only recording still tracks how much was wasted and why.

Required operations:
- Create wastage entries (one date/category, multiple lines).
- List wastage history with date and category filters.
- Safely void an entry: reverse its journal entry (if any) and restore the inventory quantities.
- Wastage summary by date range and by category/item (see the Wastage Report).

Accounting rules:

- Wastage is **not** COGS (501) and **not** a cash expense: costed wastage is Dr 514 / Cr 104 only, so inventory, profit, and the trial balance stay consistent.
- Wastage must appear as its own line in Profit and Loss (account 514), separate from Cost of Goods Sold.
- Quantities can never exceed available inventory for inventory-linked lines (validated atomically, like COGS consumption).
- Editing follows the COGS pattern: entries are corrected by voiding and re-recording, never by silent edits that duplicate journal entries.

## 4.5 Expenses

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

## 4.6 Funding and Financial Support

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

## 4.7 Withdrawals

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

## 4.8 Liabilities and Debts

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

## 4.9 Cash Management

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

## 4.10 Reports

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
14. Wastage Report (الهالك والفاقد) — by date, category, and item, with journaled cost and estimated (non-journaled) value shown separately.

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
513 – Other Expenses
514 – Wastage Expense (مصروف الهالك والفاقد) — approved subaccount for lost dough and bad-quality/spoiled bread; kept separate from COGS (501) so normal consumption is not mixed with losses.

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

### Wastage: Dough Lost Worth 20 NIS (from inventory)

Debit: Wastage Expense (514) 20

Credit: Inventory (104) 20

Quantity-only finished-bread wastage (already consumed via COGS) posts no journal; its optional estimated value is for reporting only.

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
- inventory_movements (movement types: purchase_in, consumption, wastage, adjustment)
- wastage_entries
- wastage_entry_lines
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
4. Wastage (الهالك والفاقد).
5. Expenses.
6. Funding and Support.
7. Withdrawals.
8. Liabilities and Debts.
9. Cash Management.
10. Reports.
11. Chart of Accounts.
12. Settings.

# 10. Approved Configuration

These are final approved decisions and must be respected:

- Accounting start date: January 1, 2026 by default, manually editable in Settings (not after the first recorded entry).
- Currency: NIS.
- Inventory: Purchases-based only.
- Wastage: separate module (account 514); costed wastage leaves inventory (Dr 514 / Cr 104), finished-product wastage is tracked by quantity with an optional non-journaled estimated value.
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
- Wastage (lost dough / bad-quality bread).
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

## Confirmed direction and proposed defaults

Confirmed in the discussion: implement local multi-user authentication and authorization with the three roles below. The remaining security values and implementation mechanisms in this section are proposed defaults to confirm during architecture review before coding.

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

---

# New Task: Wastage Module — Lost Dough & Bad-Quality Bread (Approved 2026-12-30)

## Goal

Record stock lost during daily work — dough that is lost/spoiled, and finished bread/pastries that are of bad quality, burnt, or otherwise unsellable — so the loss is visible in quantity, reason, and cost instead of silently distorting inventory and profit. This adds module 4.4, account 514, and the `wastage_entries` / `wastage_entry_lines` tables, and amends Sections 4.1, 4.9/4.10 (reports), 5, 6, 7, 9, 10, and 12 accordingly. The system remains fully offline with Arabic RTL UI.

## Confirmed direction and proposed defaults

Confirmed in the discussion: implement local multi-user authentication and authorization with the three roles below. The remaining security values and implementation mechanisms in this section are proposed defaults to confirm during architecture review before coding.

- Dedicated sidebar module «الهالك والفاقد» after Purchases, plus a wastage card/row on the Dashboard and a Wastage Report.
- New expense account **514 – مصروف الهالك والفاقد (Wastage Expense)**, separate from COGS (501): normal consumption stays in 501, losses go to 514.
- Categories (سبب الهالك): `dough_loss` (فقدان/تلف عجين), `bad_quality` (خبز رديء الجودة أو تالف), `burnt` (احتراق), `spoiled` (تلف أو انتهاء صلاحية), `other` (سبب آخر).
- Two line kinds in one entry: (a) inventory-linked lines costed at weighted average cost, validated against available stock; (b) finished-product lines (not in inventory) tracked by quantity/unit with an optional estimated unit cost that is **reporting-only** and never journaled.
- Corrections follow the COGS pattern: void (with reason) and re-record; no silent edit of a journaled entry.

## Requirements

1. Core service `src-core/services/wastage.js` (mirroring `cogs.js`): `createWastageEntry`, `listWastageEntries`, `voidWastageEntry`, `wastageSummary`, exposed in `src-core/index.js` as `create_wastage_entry` / `list_wastage_entries` / `void_wastage_entry` / `wastage_summary` commands. All writes transactional; dates respect the accounting start date and closed cash periods (`assertDateEditable`).
2. Schema: `wastage_entries` (date, category CHECK, journaled `total_cost`, reporting-only `estimated_total`, notes, void fields) and `wastage_entry_lines` (optional inventory FK, item name, unit text, quantity, journaled unit/total cost, estimated unit cost). `inventory_movements.movement_type` gains `'wastage'` with a `wastage_entry_id` column, including a safe rebuild migration for databases created before this module (existing movements preserved).
3. Journal: costed wastage posts Dr 514 / Cr 104 (reference type `wastage`); quantity-only entries post no journal. Voiding reverses the journal (when present), deletes the wastage movements, recomputes inventory from movements, and keeps the voided row as history. Inventory subledger must always equal the 104 ledger balance.
4. Validation (Arabic errors, atomic — no partial writes): invalid category/date, non-positive quantity, missing finished-item name, negative/non-integer estimated cost, and insufficient inventory (including merged duplicate lines for the same item) are rejected.
5. Reports: new `wastage` report (date, Arabic category, item, quantity, unit, journaled amount, estimated amount, notes) with date presets, print, and CSV; journaled and estimated totals shown separately. Account 514 appears automatically in Profit and Loss and the trial balance; the Inventory/Purchases report also exposes a wastage total.
6. Dashboard: today's wastage, total wastage, and current-month wastage computed from the database.
7. UI (Arabic, RTL): a «الهالك والفاقد» page with an entry form (date, category, notes, multi-line editor supporting both line kinds with available-quantity display for inventory items), history table with category filter, totals, and void-with-reason. No English labels are shown to the user.
8. No cash effect: wastage never touches الصندوق (101), liabilities, or sales.

## Acceptance tests

- Purchase flour/dough, record dough wastage: Dr 514 / Cr 104 posted once, inventory quantity/value and ledger 104 decrease together, cash unchanged, P&L shows 514 separately from 501.
- Wastage quantity above available stock (including two lines for the same item that only exceed stock combined) is rejected with an Arabic error and writes nothing.
- Bad-quality finished bread recorded without an inventory item: quantity/reason/estimated value are stored and reported, no journal is posted, inventory is unchanged.
- Voiding a costed entry restores inventory and balances; voiding a quantity-only entry succeeds without a journal; double-void is rejected.
- Wastage report and dashboard figures match the recorded entries; `npm test` passes with new wastage tests (journal, stock limits, void restore, report, command dispatch, legacy-DB migration).

---

# New Task: Forgotten Daily Cash Close — Detection, Warning & Late Closing (Approved 2026-12-31)

## Goal

When the owner forgets to close a day's cash (e.g. yesterday), the system must detect it, warn before the day is absorbed into a later combined close, and offer a guided late close — instead of silently merging the skipped day into the next session, after which it can never be closed separately (`PERIOD_CLOSED` locks everything on/before the last closed date in `src-core/services/helpers.js`). This amends Section 4.9 (Cash Management). The system remains fully offline with Arabic RTL UI. **No reopen/edit of closed sessions is introduced**: once closed, a session stays closed forever; all protection happens before that point.

## Confirmed direction and proposed defaults

Confirmed in the discussion: implement local multi-user authentication and authorization with the three roles below. The remaining security values and implementation mechanisms in this section are proposed defaults to confirm during architecture review before coding.

- Closing a later date over days that have cash movements: **warn + allow combined** — an explicit Arabic confirmation naming the skipped days is required, but the close is never silently blocked (empty/closed-shop days stay closable as today).
- Late close supports **both** actuals: (a) the day's physical cash was actually counted/written down; (b) it was not counted separately and is **derived** from the recorded transactions (book balance), or derived backwards from a later day's physical count minus the intervening recorded movements. A derived balance is always marked as an estimate, never presented as physically counted cash.
- **No reopen** of the last session as a repair path; prevention replaces repair.

## Requirements

1. Core detection in `src-core/services/cash.js` (logic in the core layer, independent of the UI): `getUnclosedCashDays` / extended `getCashStatus` return `earliest_unclosed_date`, `unclosed_count`, and `unclosed_days` (`{ date, expected_closing_balance, net_movement, movements_count }`). An *unclosed day* = a date after the last closed session (or the accounting start if none) and on/before the status date that has at least one `cash_movements` row with `reference_type != 'cash_session'`. Calendar days with no cash movements — and credit-only days (no account-101 movement) — are never flagged and never block closing.
2. `getCashPreview` additionally returns `skipped_unclosed_days` (unclosed days strictly before the requested session date), so the UI can warn before saving.
3. Guard in `closeCashSession` (transactional, like today): if `skipped_unclosed_days` is non-empty and `allow_skipped_days !== true`, reject atomically with the Arabic `SKIPPED_UNCLOSED_DAYS` error — nothing is written and balances are unchanged. The UI sends `allow_skipped_days: true` only after the explicit confirmation in requirement 7.
4. Closing methods: `actual` (default; the day's physical cash was counted — existing difference-note and shortage/overage journal rules unchanged), `derived` (no counted cash: without a later count the closing balance is the expected/book balance; with `today_actual_balance` + `count_date` it is derived backwards from that later count minus intervening movements, rejecting negative derivations atomically; an explanatory note is always required), and `combined` (a counted close that absorbs skipped days after explicit confirmation). Next-day opening always equals the previous closing (counted for actual/combined, derived estimate for derived), so balances continue chronologically; any real shortage hidden inside a derived day surfaces on the next counted day.
5. Schema: `cash_sessions` gains `actual_counted_balance` (nullable — `NULL` for derived closes, so a calculated balance is never counted cash), `derived_balance`, `closing_method` (`actual`/`derived`/`combined`), `closing_status` (`closed`/`derived_unverified`), `actual_source` (`counted`/`derived`), and `is_late`, via a safe rebuild migration in `src-core/db/connection.js` that preserves all rows and backfills them as counted actual closes (and relaxes the old `actual_closing_balance >= 0` CHECK). The `session_date UNIQUE` constraint already prevents duplicate closes; `PERIOD_CLOSED` behavior is unchanged.
6. Dashboard (`getDashboard` exposes `unclosed_cash_days`/`unclosed_cash_count`/`earliest_unclosed_cash_date`; `DashboardView.vue`): persistent Arabic banner when unclosed days exist, with a button opening the Cash page. A derived last close is reported as an unverified estimate (`last_derived_balance`), never as actual cash.
7. UI (Arabic, RTL, strings in `src/i18n/ar.js`): `App.vue` shows a non-blocking startup notice when an earlier day is unclosed; `CashView.vue` opens on the earliest unclosed date, shows the missed-days banner with a jump button, offers the actual/derived method choice in the close form, requires a checkbox confirming the combined close (with the skipped dates listed) before `allow_skipped_days` is sent, repeats the warning and method in the confirmation modal, and after a successful late close automatically advances to the next unclosed day. Sessions table, session details, and the Cash Reconciliation report show Arabic method/status labels («إغلاق فعلي» / «إغلاق تقديري» / «إغلاق مجمّع», «تقديري غير موثّق بالعدّ», «إقفال متأخر»).
8. Existing combined closes opt in explicitly: `allow_skipped_days: true` in `tests/cash-reports.test.mjs` seeding (Jan-31 close) and `scripts/seed-demo-data.mjs` (month-end closes), so no caller can skip silently.

## Acceptance tests

- Normal daily closing and zero-transaction closing succeed; next-day opening equals the previous closing (scenarios 1, 2, 11).
- Closing today with yesterday unclosed (and skipping several days) is rejected atomically without the flag — status, preview, and dashboard list every missed date — and succeeds as a `combined` session with the flag, after which the skipped days are locked (scenarios 3, 4, 7).
- Forgotten day closed late with a known counted actual posts its difference journal once and keeps later days closable in order (scenario 5).
- Derived closes store no counted cash (`actual_counted_balance` is `NULL`, status `derived_unverified`), require a note, derive the next opening chronologically, and surface any hidden shortage on the next counted day; count-derived splits and negative derivations are tested (scenario 6).
- Double close is rejected with `SESSION_ALREADY_CLOSED`; credit sales/purchases never affect physical cash or unclosed-day detection; owner/family withdrawals are cash outflows (scenarios 8, 9, 10).
- Legacy `cash_sessions` migration preserves rows as counted closes; `npm test` passes with the new suite in `tests/cash-closing-missed-days.test.mjs`.

---

# New Task: Process & Error Log for Failed Operations (Approved 2026-12-31)

## Goal

Give the owner and the developer a persistent, local record of failed processes and system errors — instead of only transient on-screen toasts and the single "last automatic backup status" in settings. The system remains fully offline and local, with an Arabic RTL interface.

## Confirmed direction and proposed defaults

Confirmed in the discussion: implement local multi-user authentication and authorization with the three roles below. The remaining security values and implementation mechanisms in this section are proposed defaults to confirm during architecture review before coding.

- Storage is a local SQLite table (process_log) inside the same database file — no external service, no cloud logging, no network calls, no new npm dependencies.
- Central interception in xecuteCommand (the single command dispatcher used by the UI, the Tauri sidecar, the dev bridge, and uto-backup.mjs) logs every failed command with level = 'error', command, status (the error code, e.g. INVALID_AMOUNT, PERIOD_CLOSED, INTERNAL_ERROR), and the Arabic message_ar.
- Important operational successes are also recorded at level = 'info': create_backup, estore_backup, un_scheduled_backup, set_auto_backup_enabled, clear_process_log. Business transactions (sales, purchases, …) are not logged on success to keep the log focused on failures and operational events.
- **Privacy / safety:** raw command payloads are never logged; only a small sanitized metadata object (error code + message) is stored. Logging is strictly best-effort — a logging failure must never throw, fail a command, or break an accounting transaction.
- Existing automatic-backup status fields in settings remain unchanged (still written by ecordAutoBackupResult); automatic-backup failures also appear in process_log through xecuteCommand.
- Manual clearing only (clear_process_log) with an explicit UI confirmation; clearing never touches accounting data and only deletes process_log rows.

## Requirements

1. Schema: process_log (id, occurred_at default UTC timestamp, level CHECK info/warning/rror, source, command, eference_type, eference_id, status, message_ar, details_json) plus indexes on occurred_at and (level, occurred_at) in src-core/db/schema.sql (created via CREATE TABLE IF NOT EXISTS, so existing databases migrate safely on open).
2. Service: src-core/services/log.js exports logEvent(db, event), listProcessLog(db, { level, status, from, to, limit }) (newest first, limit default 200 capped at 1000), and clearProcessLog(db) (transactional delete returning { deleted }). All UI strings live in src/i18n/ar.js (Arabic only).
3. Wiring: src-core/index.js logs failures from xecuteCommand (including UNKNOWN_COMMAND), logs the audited success events, and exposes list_process_log, get_process_log, and clear_process_log commands (and matching createSystem methods listProcessLog / clearProcessLog / logEvent).
4. UI (Arabic, RTL): a «سجل العمليات والأخطاء» card in SettingsView.vue with level filter («الأخطاء فقط» / «الكل»), refresh button, Arabic time formatting, level badges (خطأ/تحذير/معلومة), command/status/message columns, and a confirmed «مسح السجل» button.
5. Not a financial report: the log is not part of REPORT_LIST and never changes balances, journal entries, or accounting figures.

## Acceptance tests

- A failing command (e.g. unknown command UNKNOWN_COMMAND or invalid sale amount) returns ok: false as before and writes an rror row with matching status and non-empty message_ar.
- Successful business operations do not flood the log; audited operations (backup create/restore/schedule) write info rows.
- Filtering by level = 'error' returns only errors; results are ordered newest first; details_json never contains the raw payload dump.
- clear_process_log empties prior rows without affecting accounting tables; 
pm test passes with the new 	ests/process-log.test.mjs suite.

---

# New Task: Local JWT Authentication & Role-Based Authorization (Approved 2026-12-31)

## Goal

Add local multi-user sign-in and role-based authorization to the Windows accounting application. This is an offline desktop authentication system: do not add a hosted identity provider, external server, network login, cloud service, or browser-based authentication. Keep the existing Vue 3 + Tauri + Node sidecar + SQLite architecture and Arabic RTL interface.

This task adds access control for users of the application. It does **not** encrypt the SQLite database or protect it from a person who has direct filesystem access, Windows administrator access, or the ability to replace/modify the installed application. Document this local-desktop threat boundary; do not describe JWT as database encryption.

## Confirmed direction and implementation defaults

Implement local multi-user authentication and authorization with the three roles below. The user confirmed desktop implementation now with a replaceable authentication/storage boundary for a later web deployment. The access lifetime, refresh lifetime, and lockout values below are the implementation defaults.

- Support multiple local users with three roles, all displayed in Arabic:
  - `المالك` — full access, including user and role administration, system/security settings, backup/restore, and security audit history.
  - `المحاسب` — access to accounting transactions, cash management, dashboard, and reports; no user/role administration or security settings. Backup restore and security-log administration are owner-only.
  - `مستخدم للقراءة` — read-only dashboard, reports, and chart of accounts; no creating, editing, voiding, cash closing, backup/restore, or settings changes. Security audit access is owner-only unless separately approved.
- The first run must provide a setup flow to create the initial owner. There is no built-in/default username or password. Do not allow application use before initial owner setup and login.
- Access JWT lifetime: 15 minutes. Refresh-token lifetime: 30 days, with rotation on use and revocation on logout.
- Lock login for 15 minutes after 5 consecutive failed attempts. Reset the failed-attempt count after successful authentication. Show a clear Arabic message without revealing whether a username exists.
- Password change requires the current password, except for a separately designed owner recovery process. No email reset, cloud recovery, or network dependency.
- Keep authentication, authorization, roles, and permission checks in `src-core`; Vue visibility/route guards are usability controls only and are never the security boundary.
- Use built-in cryptographic primitives where practical (for example, `node:crypto` scrypt and HMAC-SHA-256); do not add dependencies without discussion. Never hardcode a signing secret or store a plaintext password, refresh token, or signing key in SQLite.
- Hold access tokens in frontend memory only. Protect any persisted refresh token and JWT signing key with Windows-protected storage (prefer DPAPI through a narrowly scoped native/Tauri integration). Do not use LocalStorage or sessionStorage for credentials.
- Authentication UI, validation messages, permission errors, setup, user management, and session controls must be Arabic and RTL. Internal identifiers and role/permission keys may be English.
- Multiple active `المالك` accounts are allowed; never delete, disable, or demote the last active owner.
- Windows desktop production uses a DPAPI-protected signing key and persisted refresh token. The frontend keeps the access token in memory. The dev bridge uses an ephemeral in-memory signing key and refresh token; restarting the development bridge signs users out.
- The scheduled-backup exemption is command-specific (`executeScheduledBackup` only), not a client-provided flag or general bypass. Because it runs as the same Windows user, that user can invoke the same local script; JWT is not protection against the Windows account owner.
- Keep the signing-key provider and frontend session-store behind replaceable interfaces. Do not implement web hosting or shared-data synchronization in this task.

## Authorization model

Define a centralized, explicit permission catalog in the core. At minimum cover:

- `dashboard.view`, `reports.view`, `accounts.view`
- create/list/edit/void permissions for sales, purchases, wastage, expenses, funding, withdrawals, liabilities, and liability payments
- `cash.view`, `cash.close`
- `settings.view`, `settings.edit`, `backup.create`, `backup.restore`
- `users.view`, `users.manage`, `security_audit.view`, `sessions.revoke`

Map each command in `src-core/index.js` to its required permission. Commands without an explicit permission declaration must fail closed once authentication is enabled. Enforce authorization in the shared core command path for the development bridge, Tauri sidecar, and CLI. Denied commands must perform no business writes.

The unauthenticated command surface is limited to checking first-run setup state, creating the first owner when no user exists, login, and the minimum token refresh/logout operations needed to establish or end a session. Validate these commands separately and do not expose a generic unauthenticated bypass.

The scheduled automatic-backup task is a pre-existing non-interactive system operation and must continue to work without an interactive user login. Its only unauthenticated route is the dedicated `executeScheduledBackup` core entry point used by `src-core/auto-backup.mjs`. Ordinary IPC/CLI requests cannot assert this authority. Do not add a generic authorization bypass. Document that a process running as the same Windows user can invoke the local script.

## Proposed SQLite additions

Add safe migrations that preserve existing accounting data and support existing installations:

### `users`

- `id` primary key
- unique normalized `username`
- `display_name`
- `password_hash` and per-user `password_salt` (or an equivalent versioned encoded hash)
- `role` constrained to the approved role identifiers
- `is_active`
- `failed_login_attempts`, `locked_until`
- `last_login_at`, `created_at`, `updated_at`

The database must always retain at least one active owner. Prevent deleting, deactivating, or demoting the last active owner.

### `refresh_tokens`

- `id`, `user_id` foreign key
- `token_hash` only (never the raw refresh token)
- `expires_at`, `revoked_at`, `created_at`, `last_used_at`
- session/family identifier needed to detect refresh-token reuse and revoke the affected token family

### `auth_audit_log`

- `id`, nullable `user_id`, `event_type`, `occurred_at`, `success`, `status`, `message_ar`, `metadata_json`
- indexes by timestamp, user, and event type as appropriate
- no passwords, password hashes, JWTs, refresh tokens, raw command payloads, or financial payload data in audit metadata

Keep this security audit trail distinct from `process_log`. It is not a financial report and must never affect journal entries, balances, or accounting calculations. Schema migrations must be transactional and tested against a pre-auth database.

## Token and session requirements

- Access JWTs must be signed and validated in the core, with a fixed algorithm (no algorithm negotiation), issuer/audience checks, expiration checks, and claims limited to what is needed (user ID, issue/expiry time, token ID, and token type).
- Do not trust role or permission claims from an old token as authoritative. Load the active user/role or otherwise enforce immediate revocation/role-change behavior.
- Refresh tokens must be random, high entropy, stored only as a cryptographic hash, rotated after successful refresh, and revocable. Detect reuse of a rotated token and revoke its session family.
- Logout revokes the refresh token. Owner session management can revoke a user's sessions. Password changes and user deactivation revoke that user's active refresh sessions.
- Expired, malformed, tampered, revoked, inactive-user, and insufficient-permission cases return stable error codes with Arabic user-facing messages.
- Restoring a database backup must not leave pre-restore sessions usable: require re-authentication and revoke/invalidate sessions as part of the restore flow or its immediate safe completion step.

## Suggested project structure

```text
src/
├── auth/
│   ├── authStore.js          # in-memory access-token/user state
│   ├── authGuard.js           # route and action usability guards
│   └── permissions.js         # UI-side permission labels/helpers
├── views/
│   ├── LoginView.vue
│   ├── FirstRunSetupView.vue
│   └── UsersView.vue
└── i18n/ar.js                # all visible authentication strings in Arabic

src-core/
├── auth/
│   ├── jwt.js
│   ├── password.js
│   ├── permissions.js
│   └── session.js
├── services/
│   ├── auth.js
│   ├── users.js
│   └── auth-audit.js
└── db/                       # schema and safe migration

src-tauri/                    # narrowly scoped Windows-protected secret storage if required

tests/
├── auth-setup.test.mjs
├── auth-login.test.mjs
├── auth-refresh.test.mjs
├── auth-lockout.test.mjs
├── authorization.test.mjs
├── auth-audit.test.mjs
└── auth-migration.test.mjs
```

This is a suggested layout; follow the repository's existing structure if it differs, without mixing authentication logic into Vue components. The current implementation uses `src/auth/state.js`, `src/auth/sessionStore.js`, `src-core/auth/key-provider.js`, and `src-core/services/auth.js`.

## Development phases

1. **Threat model and foundation:** document the local-desktop security boundary; settle protected key/refresh-token storage and the trusted scheduled-backup invocation; add transactional schema migrations and permission catalog.
2. **First-run and credentials:** first-owner setup, password hashing/verification, login, lockout, Arabic setup/login/logout UI.
3. **JWT sessions:** access JWT issue/validation, refresh rotation/reuse detection/revocation, in-memory frontend token handling and protected refresh-token persistence.
4. **Core authorization:** command-to-permission map, fail-closed enforcement, role changes/deactivation, backup/restore and scheduled backup integration.
5. **User and session management:** Arabic owner-only user administration, password changes, session revocation, last-active-owner protection.
6. **Security audit and integration:** persistent security events, Arabic audit UI for owner, process-log privacy checks, backup/restore and accounting-module integration.
7. **Verification:** full auth/authorization suite, all existing tests, Windows Tauri build and manual Arabic RTL smoke tests. Do not proceed between phases until the current phase is tested and reported.

## Acceptance tests

- First run creates an owner only through the setup flow; no default credentials exist; repeated/concurrent setup cannot create an unauthorized second initial owner.
- Correct login succeeds; wrong passwords fail with a non-enumerating Arabic message; account locks at the configured threshold and unlocks after the lock duration.
- Passwords are salted and hashed; no plaintext password, raw JWT, raw refresh token, or signing key is stored in SQLite, UI storage, process logs, or audit metadata.
- A valid access JWT works before expiry; expired, malformed, tampered, wrong-issuer/audience, revoked, inactive-user, and wrong-token-type JWTs fail.
- Refresh succeeds once, rotates the token, rejects reuse, and revokes the affected token family; logout and owner session revocation invalidate future refreshes.
- A permission matrix test covers every role and every command category. Direct core/CLI requests cannot bypass UI restrictions; denied writes leave accounting tables, journal entries, inventory, and cash unchanged.
- Owner can manage accounts/roles and review the security audit; accountant can perform permitted accounting work but cannot administer users or security settings; read-only user cannot mutate data or close cash.
- The last active owner cannot be deleted, deactivated, or demoted.
- Existing automatic backup works without an interactive login through only the narrowly authorized scheduled invocation; ordinary users cannot invoke that authority path.
- Restoring a backup forces re-authentication and does not preserve usable pre-restore sessions.
- Auth audit records login successes/failures, logout, password changes, account lockouts, user/role changes, session revocation, and authorization denials without secrets or raw payloads.
- Authentication schema migration preserves all pre-existing accounting data; `npm test` and all existing accounting/backup/wastage/cash/process-log tests pass.
- All authentication screens and messages are Arabic, RTL, and usable as the initial Windows application experience.

## Future web deployment boundary (not part of this task)

- A browser deployment needs a trusted backend; it must not receive the JWT signing key. Use server-side signing-key storage and secure `HttpOnly`, `Secure`, `SameSite` session cookies rather than browser LocalStorage.
- Decide separately whether “web support” means a browser on the same PC or a hosted multi-device service. Hosted/shared use requires a central database and a synchronization/migration design; this local SQLite file is not a shared multi-client database.
- Keep business services portable where practical, but do not claim that the current offline desktop build is already a web application.

---

# Completed Update: Sales Product Name, Security Audit Clarity & UI Polish (Completed 2026-12-31)

## Goal

Two small operator-facing refinements requested after authentication was delivered:

1. Sales must support an optional product name so the owner can record what was sold without making the field mandatory; existing sales stay valid.
2. The owner's security audit table must clearly show **who performed each action** (username) and provide a confirmed clear-all-log action for a cleaner view, while remaining owner-only and auditable at the process level.

## Requirements (implemented)

1. **Sales product name (optional):**
   - Add `sales.product_name TEXT NOT NULL DEFAULT ''` in `src-core/db/schema.sql`, plus an additive migration in `src-core/db/connection.js` (`PRAGMA table_info(sales)` → `ALTER TABLE`) so existing databases preserve all rows with an empty product name.
   - `src-core/services/sales.js` validates and normalizes `product_name` / `productName`, stores it on create, and updates it on edit while preserving it when omitted; command payloads remain backward-compatible for callers that do not send it.
   - `SalesView.vue` shows an optional «اسم المنتج (اختياري)» field (no `required`), loads/saves it when editing, shows an «اسم المنتج» column, and displays present names as an olive chip and empty names as a subtle «بدون اسم» badge; notes are truncated with full text on hover and empty notes show a muted dash.
   - Financial behavior is unchanged: product name is descriptive only and never alters journal entries, totals, or reports.
2. **Security audit clarity & clear button:**
   - `listAuthAudit` joins `users` to expose `username` and `display_name` on every audit row; for events without a linked user (e.g. failed login for an unknown username), it falls back to the sanitized `metadata_json.username`.
   - `UsersView.vue` adds a **«المستخدم»** column to «سجل الأمان» and displays the username (or `—`).
   - `auth.clearAuthAudit` deletes all `auth_audit_log` rows transactionally; command `clear_auth_audit` is owner-only (`OWNER_ONLY`) and returns `{ deleted }`. Clearing itself is recorded as an operational success in `process_log` (not in `auth_audit_log`), so the visible security log becomes empty while the clear action remains traceable.
   - UI adds a confirmed «مسح السجل» button in the security audit card header (disabled when empty), with Arabic confirmation/success messages.
3. **Verification:**
   - Automated tests cover optional product name create/edit/normalization and owner-only `clear_auth_audit` including username fields; `npm test` passes **95/95**.
   - `npm run build` and the Windows Tauri build (MSI + NSIS) succeed; `README.md` and `agent.md` updated for these changes.

## Acceptance tests (verified)

- Creating a sale without a product name succeeds and stores `''`; creating with one trims/normalizes and stores it; editing other fields preserves the existing product name; clearing it sets it to empty. Existing databases migrate safely without data loss.
- Security audit rows show the username of the acting user (and fallback username for failed logins); only the owner can call `clear_auth_audit`; non-owners receive `PERMISSION_DENIED`; after clearing, the owner's audit list is empty and accounting tables/balances are unaffected.
- All existing accounting, backup, wastage, cash, process-log, and authentication tests continue to pass.

---

# Completed Update: Windows PC Build File-Lock Failure (`os error 32`) — Prevention & Recovery (Completed 2026-12-31)

## Problem (observed 2026-12-31)

`npm run build` failed at the bundling step right after the app exe was built:

```text
Built application at: ...\src-tauri\target\release\al-zaytouna-accounting.exe
Info Patching ... with bundle type information: nsis
failed to bundle project: `The process cannot access the file because it is being used by another process. (os error 32)`
```

Root causes:

1. **Two builds running at once on the same project/target folder.** A previous `tauri build` (for example `npm run tauri:build -- --verbose` started earlier, or left running in the background/another terminal) was still alive and holding Windows file locks on `src-tauri/target/release/al-zaytouna-accounting.exe` and the NSIS staging folder `src-tauri/target/release/nsis/x64` (it left a partial `nsis-output.exe`). Starting a second build collides with those locks → `os error 32`.
2. **Raw `tauri build` without `--bundles` builds *both* MSI and NSIS** (as listed in `tauri.conf.json`). The MSI bundler wipes `target/release/wix` and re-downloads the ~295 MB WebView2 offline installer on every build, so it looks stuck at `Downloading https://go.microsoft.com/fwlink/...` for many minutes; then NSIS spends more minutes compressing the ~300 MB payload. That long silent phase is what invites starting a second build → collision.
3. `cargo`/`rustc` are often not on the PATH of a fresh Windows shell; the existing wrappers already add `%USERPROFILE%\.cargo\bin`.

## Fix implemented (automatic — no manual steps needed)

- New `scripts/lib/build-guard.mjs`, run by `scripts/build-pc.mjs` and by `scripts/tauri.mjs build` before any build starts:
  1. If the lock file `src-tauri/target/.build-guard.json` records a previous build whose process is still alive (verified to be a build process), terminate its whole process tree and wait for it to exit.
  2. Terminate stray `makensis.exe` compiling this project's installer and stray `node.exe` running this project's Tauri CLI (e.g. started manually in another terminal).
  3. Close any running app instance launched from `src-tauri/target` (e.g. the user double-clicked `target/release/al-zaytouna-accounting.exe` to test a build). A running app locks the built exe, which makes cargo fail with `Access is denied (os error 5)` and the bundler fail with `os error 32`. It is closed gracefully first (WM_CLOSE), then force-killed with its process tree if it does not exit. An installed app (Program Files / LocalAppData) is never touched and does not lock build files.
  4. Delete partial bundler staging folders `src-tauri/target/release/nsis` and `src-tauri/target/release/wix` left by an interrupted build.
  5. Write its own lock (released on exit) and set `AZ_BUILD_GUARD_ACTIVE=1` so nested wrappers (`build-pc` → `tauri.mjs`) skip the guard. Guard messages are printed as `[build-guard] ...`.
  6. If an app instance is launched from `src-tauri/target/release` **during** the build (observed: the owner double-clicked the exe from Explorer mid-build), `scripts/build-pc.mjs` detects the running target instance after the failed attempt, closes it through the guard and retries automatically (up to 4 attempts, logging `[build] Build was blocked by an app instance ... retrying`).
- `scripts/tauri.mjs build` without a `--bundles` flag now defaults to `--bundles nsis` (MSI/all remain opt-in through `npm run build:pc:msi` / `npm run build:pc:all`).
- Verified: `npm run build` produced `src-tauri/target/release/bundle/nsis/Al-Zaytouna Accounting_1.0.0_x64-setup.exe` even with leftover staging/processes from the failed builds.

## If the problem ever appears again (manual recovery notes)

1. **First just re-run `npm run build`** — the guard stops leftover builds, kills strays and cleans partial staging automatically.
2. If it still fails (e.g. guard module bypassed), stop leftover build processes for this project and any app instance running from the target folder manually in PowerShell:
   ```powershell
   Get-CimInstance Win32_Process | Where-Object {
     ($_.Name -eq 'makensis.exe' -and $_.CommandLine -match 'installer\.nsi') -or
     ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'tauri|build-pc') -or
     ($_.ExecutablePath -like 'D:\agent\zitona\src-tauri\target\*')
   } | ForEach-Object { taskkill /PID $_.ProcessId /T /F }
   ```
3. Remove the stale lock and partial staging, then rebuild:
   ```powershell
   Remove-Item -Force src-tauri\target\.build-guard.json -ErrorAction SilentlyContinue
   Remove-Item -Recurse -Force src-tauri\target\release\nsis, src-tauri\target\release\wix -ErrorAction SilentlyContinue
   npm run build
   ```
4. Rules to avoid it: never start two builds at once; do not run raw `tauri build` without `--bundles nsis` unless MSI is really needed; the NSIS step takes several minutes compressing the ~300 MB offline installer - that is normal, let it finish; the final installer is `src-tauri/target/release/bundle/nsis/Al-Zaytouna Accounting_1.0.0_x64-setup.exe`.
5. Other checks if the build still fails: confirm `cargo --version` works (or `%USERPROFILE%\.cargo\bin` exists), the Rust default toolchain is `x86_64-pc-windows-msvc` (`rustup show`), and the sidecar `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe` exists.

---

# Completed Feature: Fiscal Year-End Closing (Completed 2027-01-01)

## Goal

Implemented a proper fiscal year-end closing system in the offline Arabic RTL accounting system (Vue 3 + Tauri + Node/SQLite). The owner can explicitly close a fiscal year, carry balance-sheet continuity forward correctly, prevent edits to closed fiscal years, and preserve all existing accounting data and rules.

## Implemented direction

- **Grounded in the existing codebase:** integrated with `accounting/journal.js`, services/helpers/cash/reports/dashboard, DB schema/connection/accounts, command dispatch/permissions/audit, and tests.
- **Fiscal year:** default calendar year (Jan 1–Dec 31). Owner performs closing manually. Dashboard and startup warn when a prior fiscal year becomes eligible for closing. Respects existing `accounting_start_date` (a first partial year starts on that date).
- **Owner-only action:** only role `المالك` may perform year-end closing; accountant/read-only may view fiscal years, closing preview, opening balances, and historical reports according to existing permissions. Enforcement is in the core, not UI only.
- **Arabic RTL UI only:** all user-facing labels/messages/dialogs are Arabic (`إقفال السنة المالية`, `السنوات المالية`, `السنة المالية مغلقة`, `قيد إقفال السنة`, `الأرصدة الافتتاحية`, `صافي الربح`, `صافي الخسارة`, `أرباح سنوات سابقة`). A review screen is required before final confirmation.
- **No silent accounting-rule changes:** no data deletion/replacement, no demo data, no cash/inventory quantity side effects, and the existing COGS reporting limitation remains explicitly documented.

## Accounting design (implemented)

1. **Closing journal entry (annual):** one balanced closing entry per fiscal year, posted atomically, with unique reference type `year_end_close` and `reference_id = year`. Duplicate closing is prevented by the fiscal-year status, the active journal uniqueness constraint, and service checks.
2. **Accounts closed:** all revenue accounts (401 sales revenue and 402 non-repayable support/other income) and expense accounts (501–514) are closed into equity account **303 – أرباح سنوات سابقة (Retained Earnings)**. Net profit credits 303; net loss debits 303. Zero-activity years close without a synthetic journal.
3. **Accounts carried forward:** balance-sheet accounts (101–106, 201–204, 301–303, including owner-drawings equity accounts) remain open/cumulative. Owner drawings remain separate from operating expenses.
4. **No synthetic opening journal duplication:** no opening journal entries are posted. New-year opening balances are derived from cumulative balances through prior year end and exposed through `get_fiscal_year_opening_balances` and the `السنوات المالية` page.
5. **Integrity constraints:** closing journal balances (debits = credits), inventory subledger equality with account 104 is preserved, and closing does not modify cash sessions/movements or inventory quantities.

## Fiscal-year lock (implemented)

- Separate **fiscal-year lock** in `fiscal_years` (independent from daily cash `PERIOD_CLOSED`).
- `assertDateEditable` checks fiscal-year closure first and then daily cash restrictions. After closing 2026, normal writes dated <= 2026-12-31 are rejected with Arabic `FISCAL_YEAR_CLOSED`, while >= 2027-01-01 is allowed.
- Narrow technical exception: only the annual `year_end_close` posting bypasses the daily-cash/fiscal lock path; it still enforces fiscal-year eligibility, chronological prior-year closure, unclosed-cash-day checks, and all other journal validations. `closeCashSession` also rejects new closes inside a closed fiscal year.

## Daily cash interaction (implemented)

- Before annual closing, unclosed cash-movement days are detected with the existing `getUnclosedCashDays` logic up to the fiscal year end.
- The review screen lists those dates and blocks closing with Arabic `UNCLOSED_CASH_DAYS` until the owner resolves them through the existing daily cash workflow (actual/derived/combined). No unclosed day is silently absorbed and no daily cash session is auto-created.

## Database and migration (implemented)

- Added `fiscal_years` table in `src-core/db/schema.sql` with `id`, unique `year`, `year_start`, `year_end`, `status` (`open`/`closed`), `closed_at`, `closed_by_user_id`, `closing_journal_entry_id`, `notes`, `created_at`, `updated_at`; constraints enforce valid dates/status/closed-row consistency; indexes cover status/end and unique closing journal references.
- Added account **303 – أرباح سنوات سابقة** to `src-core/db/accounts.js` seeding (`INSERT OR IGNORE`), so existing databases receive it safely.
- Schema creation is additive and idempotent; existing accounting records are preserved (verified by migration test).

## Reporting and UI (implemented)

- Profit & Loss is period-bounded and supports the selected fiscal year (`options.fiscal_year` or the report fiscal-year selector). It excludes `year_end_close` entries so a closed year still shows its original revenue/expenses instead of zero.
- Financial Position remains cumulative to the as-of date and includes retained-earnings account 303 and the equation check.
- Trial Balance / Accounts supports fiscal-year or as-of-date selection.
- Dashboard shows current and displayed fiscal-year status and warns when a prior fiscal year is eligible for closing, with a link to the new page.
- Dedicated Arabic `السنوات المالية` page includes the year list, review modal, blockers, proposed closing journal, effect summary, final confirmation checkbox, and derived opening-balances view.
- Historical closed years remain available for reporting. Reports page includes a fiscal-year selector in addition to custom date ranges.

## Permissions, audit, and commands (implemented)

- Core commands: `list_fiscal_years`, `get_fiscal_year_close_preview`, `close_fiscal_year`, `get_fiscal_year_opening_balances`; `get_report` / `get_accounts` / `get_trial_balance` accept fiscal-year selection.
- `close_fiscal_year` is owner-only in the core permission catalog; all roles can view fiscal-year metadata, preview, and opening balances.
- Successful closing is logged in `process_log` and written to `auth_audit_log` as `fiscal_year_closed` (safe metadata: year, journal id presence, who/when stored in `fiscal_years`).

## Testing and acceptance criteria (verified)

- Successful closing creates one balanced closing journal and marks the year closed; duplicate closing is rejected (`FISCAL_YEAR_ALREADY_CLOSED`).
- Profit (`401`+`402` and expenses -> credit 303), loss (debit 303), and zero-activity no-journal cases are tested.
- Historical transactions/edits/voids/cash closes are blocked after close; new-year transactions are allowed; prior open years must be closed chronologically.
- Inventory subledger remains equal to account 104; no cash/inventory movement side effects.
- Unclosed cash-day detection blocks closing and reports dates; year-end closing journal still posts on 12-31 when that daily cash session is closed.
- Owner-only permissions, security audit, process log, and all-role viewing are tested.
- Fiscal-year P&L, Financial Position, opening balances, dashboard status/warning, partial first year, and safe legacy migration are tested.
- `tests/fiscal-years.test.mjs` covers 10 scenarios; `npm test` passes **105/105**, and `npm run build:web` succeeds.

## Implemented design decisions

1. Close **all revenue accounts (401 and 402)** and expenses 501–514 into 303.
2. Account 303 Arabic name: `أرباح سنوات سابقة` (English: Retained Earnings).
3. A partial first period after `accounting_start_date` is closable as the first fiscal year (year_start = accounting_start_date).
4. Closing journal date is the fiscal `year_end`; the closing entry has only the narrow daily-cash-lock exception described above.
5. Zero revenue/expense movement closes the year with no journal entry and a clear Arabic confirmation message.
6. UI placement: dedicated `السنوات المالية` page in the sidebar.
7. Reports include a fiscal-year selector in addition to custom date ranges.
8. Post-close corrections are allowed only as new entries in an open future period; editing/voiding closed-year records is blocked.

---

# Completed Feature: Annual Financial Reporting Package (Completed 2027-01-01)

## Goal

Build a complete annual financial reporting package inside the offline Arabic RTL accounting system (Vue 3 + Tauri + Node/SQLite). The package is selected by fiscal year and contains a landing summary page plus 19 detailed reports covering the financial statements, business performance, financial control, and annual financial ratios — while preserving all existing accounting records, closing behavior, fiscal-year locks, and the existing 17-report periodic list.

## Status and conditions

- **Completed 2027-01-01 in all six phases** (foundation, statements, financial control, ratios/checklist/anomaly, performance analyses, UI/export/print/docs). The original six-phase plan and conditions are preserved below for reference.
- The implementation follows the six-phase sequence below; every phase passed its focused tests, the full test suite, closing checks, and historical-report checks before the next phase began.
- Preserve existing accounting records, closing behavior, fiscal-year locks, and the existing 105-test baseline.
- Do **not** add new fiscal-year closing blockers without explicit approval. Checklist reconciliation/inventory/COGS issues remain warnings only.
- Do **not** add customer management, production/recipe, stocktake, or bank modules as part of this reporting task.
- No new database migrations unless genuinely required (current plan requires none).
- Keep COGS limitations visible in all affected reports; never imply ledger reconciliation proves physical inventory accuracy.
- All user-facing reports, labels, formulas, explanations, and warnings must be Arabic RTL; calculations live in core services, never in Vue.

## Final approved report list

### Package landing page

**`annual_summary` — ملخص السنة المالية** (landing page, not counted among the 19 detailed reports)

Shows: selected fiscal year, exact period, status, partial-year indicator, currency NIS; key figures from the core reports; fiscal-year closing status and checklist summary; COGS and data-quality warnings; a compact **المؤشرات المالية السنوية** section using the same core ratio results as report 19; links/cards to the reports below; print, CSV and package-print actions.

### Detailed reports — 19 reports

| # | Key | Arabic title | Main content |
|---|---|---|---|
| **Financial statements** ||||
| 1 | `annual_profit_and_loss` | قائمة الدخل السنوية | 401 sales, 501 COGS, gross profit = 401 − 501, operating expenses, 402 other income separately below gross profit, net result |
| 2 | `annual_financial_position` | المركز المالي السنوي | Cumulative assets, liabilities, equity including current/unclosed result, 303 separately, drawings as negative equity |
| 3 | `annual_trial_balance` | ميزان المراجعة السنوي | Opening Dr/Cr, period Dr/Cr, closing-entry Dr/Cr, ending Dr/Cr |
| 4 | `general_ledger` | دفتر الأستاذ العام | Account ledger: opening, lines, running balance, closing; account index |
| 5 | `annual_cash_flow` | قائمة التدفقات النقدية السنوية | Corrected cash flow: actual operating/investing/financing flows separated from cash reconciliation adjustments, plus physical-count/derived reconciliation |
| 6 | `statement_of_changes_in_equity` | قائمة التغير في حقوق الملكية | Capital, drawings, retained earnings 303, current/unclosed result, closing transfer |
| 7 | `opening_balances` | تقرير الأرصدة الافتتاحية | Derived opening balances, prior closing comparison, difference and checks |
| **Business performance** ||||
| 8 | `annual_sales_analysis` | تحليل المبيعات السنوي | Annual/monthly/cash-credit/product analysis; reconciliation to 401; no claimed customer or quantity data |
| 9 | `annual_expense_analysis` | تحليل المصروفات السنوي | Ledger-based expense analysis by account/category and month; source reconciliation |
| 10 | `annual_purchases_analysis` | تحليل المشتريات السنوي | Monthly, supplier, item, quantity and average-cost analysis; reconciliation to purchase journals/movements |
| 11 | `annual_wastage_analysis` | تحليل الهالك والفاقد السنوي | Reason/item/unit/month analysis; journaled cost vs estimated non-journaled value |
| 12 | `year_end_inventory_valuation` | تقييم المخزون الدفتري في نهاية السنة | **Historical book** quantity/value by item; explicitly not physically verified inventory |
| 13 | `monthly_financial_trend` | الاتجاه المالي الشهري | Monthly ledger revenue, COGS, expenses, net, margins, cash, with memo operational data |
| **Financial control** ||||
| 14 | `annual_receivables` | تقرير الذمم المدينة — ضوابط وسجلات | Separate ledger control balances, credit-sales records, and recoverable advances; no claimed customer balances or aging |
| 15 | `annual_payables_debts` | تقرير الذمم الدائنة والالتزامات | Year-end outstanding by debt type/account, movement, aging, dated payments, ledger reconciliation |
| 16 | `annual_cash_reconciliation` | ملخص التسوية النقدية السنوي | Ledger cash summary, session methods, differences, coverage, last physical count vs derived balances |
| 17 | `account_anomaly_review` | مراجعة حركة الحسابات والاستثناءات | Integrity, reconciliation, linkage, normal-balance, cash and closed-year checks |
| 18 | `year_end_checklist` | قائمة تحقق إقفال السنة | Formal checklist reusing close preview; warnings only; no new closing blockers |
| **Summary and indicators** ||||
| 19 | `annual_financial_ratios` | المؤشرات المالية السنوية | Eight indicators with formula, sources, result or “غير متاح”, Arabic explanation and data-quality warning |

The existing 17 periodic reports remain in the periodic tab. Existing `cash_flow` remains a detailed cash-movement report and is clearly distinguished from the new classified annual cash flow statement.

## Required accounting corrections

### Profit and Loss

- Sales revenue = 401 credits − 401 debits, excluding `year_end_close`.
- COGS = 501 debits − 501 credits, excluding `year_end_close`.
- **Gross profit = 401 − 501 only.**
- Account 402 is shown separately as **other income below gross profit** (removes the current practice of including 402 in gross profit).
- Operating result = gross profit − operating expenses (502–514 excluding 501).
- Net result = operating result + 402.
- 402 remains revenue for closing and net result, but is never presented as sales revenue or gross margin; sales revenue and non-repayable support/other income stay distinct.

### Inventory valuation

- Arabic title: **تقييم المخزون الدفتري في نهاية السنة**.
- Historical quantity and value are reconstructed from dated inventory movements (movement-based valuation), not from current `inventory_items`.
- Explicitly states: it is **historical book value**, not a physical count; reconciliation to account 104 proves only book-to-book consistency; it does not prove physical existence, condition, completeness of recorded movements, or net realizable value; before accounting start inventory is assumed zero and no stocktake adjustment exists.
- No physical-verification column is fabricated; physical verification status shows «غير متوفر — لا يوجد جرد فعلي مسجل».
- The same distinction applies to inventory turnover.

### Accounts Receivable

The AR report has three clearly separated sections plus a reconciliation memo:

1. **Ledger control balances** — opening, debits, credits, closing for 103 and 1031 using cumulative activity through year-end.
2. **Credit sales records** — active credit sales up to year-end: date, amount, optional product name; explicitly labelled as sales records only, not confirmed outstanding customer balances; customer shown as «غير محدد»; no aging buckets and no per-customer outstanding claims.
3. **Recoverable advances** — recoverable withdrawals, beneficiary, original amount, dated settlements up to year-end (from `withdrawal_settlements`, not current `settled_amount`), and outstanding amount as of year-end.
4. **Reconciliation memo** — compares ledger 103/1031 with composed records and explains differences; a zero difference still does not prove a specific credit sale is unpaid or collectible.

Required Arabic disclosure:

> **لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات.** لا يتتبع النظام العملاء ولا يسجل تحصيل المبيعات الآجلة أو تخصيص الدفعات عليها؛ لذلك لا يمكن إثبات أن رصيد أي بيع آجل ما زال قائماً، ولا تحديد أعمار الذمم حسب العميل. الأرقام المعروضة هي أرصدة ضبط دفترية وسجلات مبيعات آجلة وسلف قابلة للاسترداد، وليست كشف ذمم مؤكداً.

### Corrected annual cash flow classification

Core rule: **actual cash flows** are account 101 movements whose journal entry is **not** `reference_type = 'cash_session'`. `cash_session` difference entries are **cash reconciliation adjustments**, never operating, investing, or financing cash flows.

| Section | Actual inflows | Actual outflows |
|---|---|---|
| **Operating** | Cash sales (401); non-repayable support/other income (402); actual cash receipts from operating activity | Cash purchases of inventory; cash operating expenses; payments of supplier/accrued/other operating liabilities |
| **Investing** | Recoverable advance settlements; asset disposals if any | Recoverable advances; equipment/prepaid asset purchases if any |
| **Financing** | Owner capital contributions (301); loans and repayable funding proceeds (202) | Loan/repayable-funding repayments; permanent owner/family/other withdrawals (302/3021/3022) |

Mapping details:

- Operating inflows: `sale` cash entries (401); `funding` types `family_support`/`other_support` (402).
- Operating outflows: `purchase`, `expense`, and `liability_payment` for operating liabilities (201, 2011, 2012, 204; supplier/accrued/other operating debts).
- Financing inflows: owner capital (301), loans/repayable funding (202), manual liability entries credited to 202.
- Financing outflows: `liability_payment` for 202/loan/repayable funding; non-recoverable withdrawals.
- Investing inflows: `withdrawal_settlement` for recoverable advances; cash received from asset accounts 105/106.
- Investing outflows: recoverable withdrawals (103/1031); cash purchases of assets 105/106.
- Any non-`cash_session` 101 movement not matched goes to a separate line «تدفقات نقدية فعلية أخرى غير مصنفة» with a warning; it is never dropped.
- Account 102 Bank is excluded and shown only as a memo with a warning if it has movement.
- Non-cash transactions (credit sales, credit purchases, credit expenses, etc.) never appear in cash flows.

Statement structure:

1. Actual operating cash flows — inflows, outflows, net.
2. Actual investing cash flows — inflows, outflows, net.
3. Actual financing cash flows — inflows, outflows, net.
4. Net actual cash flows = operating + investing + financing.
5. **Cash reconciliation adjustments — not actual cash flows** — shortages/overages discovered at closing; net adjustments reconciled to ledger 101 lines with `reference_type = 'cash_session'`.
6. Net change in ledger cash = net actual cash flows + net reconciliation adjustments.
7. Ledger cash reconciliation: opening ledger cash 101 + net change = closing ledger cash 101, equal to cumulative ledger 101 at year-end.

Physical-count / derived reconciliation section «مطابقة النقدية الدفترية مع آخر جرد فعلي والرصيد التقديري»:

- Ledger cash at year-end.
- Latest physical cash count up to year-end: date and `actual_counted_balance` from the latest actual/combined session with a counted balance.
- Bridge: last counted amount + net actual cash flows after count date + net reconciliation adjustments after count date = year-end ledger cash; residual check must be 0 or flagged. Movements after count cover the full interval from count date to year-end, not only the current fiscal year.
- Latest derived closing up to year-end, if any: date and derived balance, labelled **تقديري غير موثق بالعدّ**, never mixed with or called physical cash; its effect appears in adjustments after count.
- Physical verification status: if the last count is before year-end, state year-end physical cash is not verified and a zero bridge explains only book movements; if no count exists, show «لا يوجد جرد نقدي فعلي مسجل» with no counted amount.

The Annual Cash Reconciliation Summary uses the same separation.

## Annual Financial Ratios — «المؤشرات المالية السنوية»

Presentation rules: every indicator returns Arabic name, formula, required source accounts/records, result or **غير متاح** with reason, short Arabic explanation, and data-quality warning. No calculation with zero/negative denominator where inappropriate or missing data. Open-year/partial-year results are marked **أولي / فترة جزئية** and not annualized. COGS limitations appear on every affected ratio. Ratios are calculated in the core service; Vue only renders them. No current/non-current classification, operating-day calendar, customer module, stocktake module, production module, or bank module is added.

### Exact formulas and availability

1. **Sales growth — نمو المبيعات**
   - Formula: `((إيرادات المبيعات 401 للسنة الحالية − إيرادات المبيعات 401 للسنة السابقة) ÷ إيرادات المبيعات 401 للسنة السابقة) × 100`
   - Sources: 401 net credit movement excluding `year_end_close` for both years; `fiscal_years` metadata.
   - Availability: both current and prior fiscal years exist and are closed/final, complete comparable annual periods (not partial first year), prior-year 401 > 0. Current-year 401 may be zero (growth −100%). Otherwise **غير متاح**.
   - Explanation: «يقيس نسبة تغير إيرادات المبيعات (حساب 401) عن السنة المالية السابقة. لا يشمل الدعم والإيرادات الأخرى (402).»
   - Warning: «لا تُقارن سنة جزئية بسنة كاملة، ولا تُستخدم سنة مالية مفتوحة. النمو محسوب من إيرادات المبيعات فقط، وقد يتأثر بمزيج الأسعار والكميات دون تفصيل.»

2. **Gross profit margin — هامش الربح الإجمالي**
   - Formula: `((401 − 501) ÷ 401) × 100 = مجمل الربح ÷ إيرادات المبيعات 401`
   - Sources: 401 and 501 excluding `year_end_close`.
   - Availability: 401 > 0 and recorded 501 > 0. If 501 = 0, **غير متاح** (a zero recorded COGS would produce a misleading 100% margin).
   - Explanation: «نسبة مجمل الربح إلى إيرادات المبيعات (401)، حيث مجمل الربح = 401 − 501. يقيس ربحية المبيعات قبل المصروفات التشغيلية والدعم.»
   - Warning: «تحذير: 501 يعتمد على قيود استهلاك يدوية وغير مرتبط بالإنتاج أو الكميات المبيعة؛ قد يكون الهامش غير دقيق. لا يشمل 402.»

3. **Net profit margin — هامش صافي الربح**
   - Formula: `(صافي النتيجة ÷ 401) × 100` where `صافي النتيجة = 401 + 402 − 501 − مصروفات 502–514` excluding `year_end_close`.
   - Sources: 401, 402, 501–514 excluding `year_end_close`.
   - Availability: 401 > 0 and recorded 501 > 0 when 401 > 0; otherwise **غير متاح**. Negative result allowed and shown negative.
   - Explanation: «نسبة صافي الربح أو الخسارة إلى إيرادات المبيعات (401). يشمل البسط الإيرادات الأخرى والدعم (402) وجميع المصروفات.»
   - Warning: «تحذير: يعتمد على 501 المسجل يدوياً وقد تكون تكلفة البضاعة المباعة ناقصة؛ كما أن إدراج 402 في البسط قد يرفع الهامش دون أن يكون ناتجاً عن المبيعات.»

4. **Operating expense ratio — نسبة المصروفات التشغيلية**
   - Formula: `(مجموع المصروفات التشغيلية 502–514 باستثناء 501 ÷ 401) × 100`
   - Sources: direct ledger balances of 502–514 excluding 501 (including 5131 and custom expense subaccounts), excluding `year_end_close`; account 401.
   - Availability: 401 > 0; does not require COGS. Includes wastage 514 and cash difference 5131 as presented in the approved P&L.
   - Explanation: «نسبة المصروفات التشغيلية (502–514 عدا 501) إلى إيرادات المبيعات 401؛ تقيس عبء المصروفات التشغيلية مقارنة بالمبيعات.»
   - Warning: «لا تعتمد على تكلفة البضاعة المباعة (501)، لكنها تشمل الهالك 514 وفروق التسوية النقدية 5131 حسب القيد؛ وقد تختلف عن مصروفات التشغيل الجارية إذا كانت هذه البنود جوهرية. الدعم 402 ليس في المقام.»

5. **Owner withdrawals ratio — نسبة سحوبات المالك**
   - Formula: `(إجمالي السحوبات النهائية ÷ صافي الربح) × 100` where final withdrawals = net debit movement in direct accounts `302 + 3021 + 3022` during the fiscal year, excluding closing entries; recoverable advances (103/1031) excluded; owner/family/other split shown as memo detail.
   - Sources: 302, 3021, 3022; net result from the P&L calculator.
   - Availability: net profit > 0; if 401 > 0 then recorded 501 > 0; otherwise **غير متاح**. Net profit ≤ 0 → **غير متاح**. Zero withdrawals with positive profit gives 0%.
   - Explanation: «نسبة إجمالي السحوبات النهائية (المالك والعائلة وسحوبات أخرى؛ الحسابات 302 و3021 و3022) إلى صافي الربح. تبين الجزء من الربح الذي تم سحبه، وليست مصروفاً.»
   - Warning: «تشمل السحوبات النهائية فقط ولا تشمل السلف القابلة للاسترداد (103/1031). تتأثر بدقة صافي الربح، خصوصاً اكتمال 501؛ وإذا كان صافي الربح صفراً أو سالباً لا تُحتسب النسبة.»

6. **Current ratio — نسبة التداول**
   - Formula: `الأصول المتداولة ÷ الخصوم المتداولة`
   - Required sources: classified current assets and current liabilities including maturity/due-date classification for loans and liabilities.
   - Availability: **غير متاح دائماً في هذا النطاق** — no current/non-current classification exists; equipment 105 is not automatically current; loans 202 have no maturity split; linked purchase/expense liabilities lack due dates. No approximate ratio from total assets/liabilities is shown.
   - Explanation: «تقيس قدرة الأصول المتداولة على تغطية الخصوم المتداولة. تتطلب تصنيفاً متداولاً/غير متداول وتواريخ استحقاق.»
   - Warning: «لا يمكن احتساب النسبة حالياً: لا يوجد تصنيف للأصول والخصوم المتداولة، ولا لمدد القروض أو تواريخ استحقاق الالتزامات المرتبطة بالمشتريات والمصروفات. لن يُعرض رقم تقريبي لتجنب التضليل.»

7. **Inventory turnover — معدل دوران المخزون**
   - Formula: `501 ÷ ((رصيد 104 أول الفترة + رصيد 104 آخر الفترة) ÷ 2)` using opening and closing **book inventory** values from the historical movement-based valuation.
   - Sources: 501 excluding `year_end_close`; 104 at the day before `year_start` and at `year_end`, reconciled to the historical movement valuation.
   - Availability: average book inventory > 0 and recorded 501 > 0; otherwise **غير متاح**. Partial/open period may show only with period-status warning and is not annualized.
   - Explanation: «عدد مرات استهلاك/صرف المخزون الدفتري خلال الفترة، بناءً على تكلفة البضاعة المباعة المسجلة (501) ومتوسط رصيد المخزون الدفتري (104). ليس مقياساً للتحقق المادي.»
   - Warning: «تحذير: 501 يعتمد على قيود استهلاك يدوية وقد يكون ناقصاً، و104 قيمة دفترية تاريخية غير مؤكدة بجرد فعلي؛ لذلك النسبة إرشادية ولا تعكس دوران المخزون الفعلي. لا تُفهرس سنوياً للفترات الجزئية أو المفتوحة.»

8. **Average daily sales — متوسط المبيعات اليومي**
   - Required formula: `إجمالي المبيعات ÷ عدد أيام التشغيل الفعلية`
   - Required sources: sales revenue/records and an actual operating-days record/calendar.
   - Availability of the required indicator: **غير متاح** — the system records no actual operating days, open/closed business days, or attendance; sales dates are not operating days.
   - Explanation: «يقيس متوسط قيمة المبيعات اليومية استناداً إلى أيام التشغيل الفعلية. لا يتوفر في النظام سجل لأيام التشغيل الفعلية.»
   - Warning: «المؤشر الرسمي غير متاح لعدم وجود سجل لأيام التشغيل الفعلية. لا تُستخدم أيام المبيعات المسجلة كبديل معتمد لأن أيام العمل التي لم تُسجل فيها مبيعات قد تغيب عن الحساب.»
   - **Auxiliary proxy, clearly separated and never the official indicator:** formula `إجمالي المبيعات لنشاط البيع ÷ عدد تواريخ البيع الفريدة التي تحتوي مبيعات نشطة`; source active `sales` records and `sale_date`, reconciled to 401; available when sales > 0 and at least one distinct recorded sale date. Label: **متوسط المبيعات لكل يوم بيع مسجل — مؤشر مساعد غير معتمد**. Warning: «ليس عدد أيام التشغيل الفعلية؛ الأيام التي لا توجد فيها مبيعات مسجلة لا تظهر، وقد يبالغ المتوسط إذا كانت هناك أيام عمل بلا مبيعات أو مبيعات غير مسجلة.»

### Ratio availability summary

| Indicator | Status |
|---|---|
| Sales growth | Calculated only with comparable closed/full years and prior 401 > 0 |
| Gross profit margin | Calculated only with 401 > 0 and recorded 501 > 0; COGS warning |
| Net profit margin | Calculated only with 401 > 0 and recorded 501 > 0; COGS/402 warning |
| Operating expense ratio | Calculated with 401 > 0; composition warning |
| Owner withdrawals ratio | Calculated only with positive net profit; COGS/withdrawals warning |
| Current ratio | **غير متاح** — missing current/non-current classification and maturities |
| Inventory turnover | **غير متاح** if average book inventory ≤ 0 or recorded 501 = 0; otherwise limited-accuracy result |
| Average daily sales | **غير متاح** for actual operating days; auxiliary proxy shown separately with warning |

## Migrations and scope guardrails

- No new database migrations are required for any report, ratio, or cash-flow correction.
- No customer management, production/recipe, stocktake, or bank module is added.
- No new fiscal-year closing blockers are introduced; closing eligibility and `close_fiscal_year` behavior remain unchanged.
- Checklist reconciliation and COGS issues remain warnings only unless separately approved later.
- Existing records, closing journals, locks, and historical reports are preserved.
- All user-facing report titles, labels, formulas, explanations, and warnings are Arabic RTL.

## Six-phase implementation sequence

| Phase | Updated scope | Tests / exit condition |
|---|---|---|
| **Phase 1** | Reporting foundation; shared P&L calculator; corrected P&L (401 − 501 gross; 402 below); Financial Position; Opening Balances; warnings/report envelope; annual registry and read commands/permissions skeleton | Core tests for P&L gross/support separation, FP current-result presentation, opening ties, permissions, Arabic labels; full suite green |
| **Phase 2** | Annual Trial Balance; General Ledger; Statement of Changes in Equity; **corrected Annual Cash Flow Statement** with actual flows separated from cash-session adjustments and physical/derived cash reconciliation | Statement tests including cash-flow classification, opening/actual/adjustments/closing reconciliation, physical count/derived bridge, closed-year P&L visibility; full suite green |
| **Phase 3** | **Book** year-end inventory valuation (not physical); AR report with three separated sections and no customer-balance claims; AP/debts as-of with dated payments and aging; annual Cash Reconciliation Summary | Tests for inventory 104 reconciliation without physical claim, AR dated settlements and no customer aging, AP dated payments vs current remaining balance, cash coverage/method counts; full suite green |
| **Phase 4** | Anomaly Review; Year-End Checklist (warnings only, reusing preview); **Annual Financial Ratios** core calculator and all eight indicators including unavailable states and auxiliary proxy | Tests for every ratio formula, denominator/availability guards, current ratio unavailable, actual operating days unavailable, COGS warnings, checklist does not change close eligibility; full suite green |
| **Phase 5** | Annual performance reports: Sales, Expense, Purchases, Wastage, Monthly Financial Trend, with monthly/item/supplier/reason analyses and ledger reconciliations | Tests for aggregations, monthly sums, no double counting of COGS/purchases/wastage/expenses, source reconciliations, warnings; full suite green |
| **Phase 6** | Annual package UI: Reports tabs, summary page including **المؤشرات المالية السنوية**, standalone ratios report, report viewer, charts, fiscal-year selector, Arabic RTL, CSV/print, Fiscal Years checklist integration, comparatives, docs, final verification | Vite/browser RTL and print/CSV verification; build web; full test suite; closing/historical regression checks; all files and formulas reported |

No phase is bypassed. Each phase must pass its focused tests, the complete suite, and fiscal-year closing/historical-report checks before the next phase starts.

## Test changes

1. **P&L tests:** gross profit uses only 401 − 501; 402 separate below gross profit; loans/capital/support are not sales; closed-year P&L remains visible and excludes `year_end_close`.
2. **Cash flow tests:** actual operating/investing/financing totals exclude all `cash_session` journals; shortage/overage adjustments appear only in the reconciliation-adjustment section; opening ledger cash + net actual flows + net adjustments = closing ledger cash; last physical count bridge equals closing ledger with residual check; derived closing shown separately and never as counted cash; no-count case handled without a fabricated physical balance; 102 Bank memo/warning tested; existing detailed `cash_flow` report remains valid and clearly distinguished.
3. **Inventory valuation tests:** historical values reconstructed from movements, not current `inventory_items`; 104 reconciliation labelled book-to-book only; report never presents book value as physically verified; current inventory report remains separate.
4. **AR tests:** ledger 103/1031, credit-sales records, and recoverable advances in separate sections; credit sales not presented or aged as confirmed outstanding customer balances; historical recoverable advance outstanding uses settlements dated up to year-end, not current `settled_amount`; required Arabic disclosure present.
5. **AP and cash reconciliation tests:** AP as-of year-end uses original amount minus payments dated up to year-end, not current `remaining_balance`; aging due-date missing warning present; cash summary separates sessions, adjustments, unclosed/absorbed days, and derived sessions.
6. **Ratio tests:** every ratio returns formula, sources, result/unavailable state, explanation, and warning; sales growth unavailable for missing, open, or partial comparative years and zero prior revenue; gross/net margin unavailable when 401 > 0 and 501 = 0; operating expense ratio includes 502–514 excluding 501 and uses 401 only in the denominator; owner withdrawals ratio excludes recoverable advances and is unavailable when net profit ≤ 0; current ratio always unavailable with explicit reason; inventory turnover unavailable when average inventory ≤ 0 or 501 = 0; actual-operating-day average daily sales unavailable while auxiliary proxy is separate and never substituted; no division by zero anywhere.
7. **Closing and migration regression tests:** closing preview/close unchanged; no new blockers from checklist/reconciliation warnings; no schema migration added and existing legacy migration tests stay green; existing 105 tests continue to pass, updating only expectations intentionally changed by corrected presentation.
8. **UI/export verification:** Arabic RTL labels, charts, unavailable states; CSV includes all sections, Arabic headers, BOM, exact decimal NIS, warnings, and ratio unavailable reasons; print layout separates actual cash flows from reconciliation adjustments and ratios from notes; build web and full suite pass.

## Relevant files

- `src-core/services/reports.js`: existing 17 reports, P&L/Financial Position/cash reconciliation/report CSV logic.
- `src-core/accounting/journal.js`: ledger, trial balance, period trial balance, journal helpers.
- `src-core/services/fiscal-years.js`: fiscal-year ranges, closing preview/close, opening balances.
- `src-core/services/cash.js`: cash preview, cash sessions, unclosed-day detection, difference journals.
- `src-core/index.js`: command dispatch and system API registration.
- `src-core/auth/permissions.js`: read-only/owner command permissions.
- `src-core/db/schema.sql`: existing schema; no migration planned.
- `src/views/ReportsView.vue`: periodic report UI; must host annual package tab.
- `src/views/FiscalYearsView.vue`: closing review modal; must integrate checklist summary/detail.
- `src/utils/reportUtils.js`: report display formatting and CSV export.
- `src/utils/print.js`: isolated print flow.
- `src/i18n/ar.js`: Arabic report labels/messages.
- `src/style.css`: report and print styles.
- `tests/fiscal-years.test.mjs`: closing and historical-report regression coverage.
- `tests/cash-reports.test.mjs`: existing report, cash, CSV coverage.

## Implementation completed (2027-01-01)

- **Status:** All six phases implemented and verified; the 29 new annual tests plus the full suite pass **134/134** and `npm run build:web` succeeds. The Windows PC build (`npm run build`) also succeeded and produced `src-tauri/target/release/bundle/nsis/Al-Zaytouna Accounting_1.0.0_x64-setup.exe`.
- **Core:** `src-core/services/annual-reports.js` (registry, dispatcher, `get_annual_report_list`, `get_annual_report`, `get_annual_package`) and `src-core/services/annual/` (`context`, `profit-and-loss`, `financial-position`, `trial-balance`, `cash-flow`, `inventory`, `receivables`, `payables`, `cash-reconciliation`, `anomaly`, `checklist`, `ratios`, `performance`, `summary`). Commands are registered in `src-core/index.js`, declared read-only in `src-core/auth/permissions.js`, and available to owner, accountant, and read-only roles.
- **Reports delivered:** landing `annual_summary` plus the 19 detailed reports exactly as specified: `annual_profit_and_loss`, `annual_financial_position`, `annual_trial_balance`, `general_ledger`, `annual_cash_flow`, `statement_of_changes_in_equity`, `opening_balances`, `annual_sales_analysis`, `annual_expense_analysis`, `annual_purchases_analysis`, `annual_wastage_analysis`, `year_end_inventory_valuation`, `monthly_financial_trend`, `annual_receivables`, `annual_payables_debts`, `annual_cash_reconciliation`, `account_anomaly_review`, `year_end_checklist`, `annual_financial_ratios`.
- **Accounting corrections verified:** gross profit = 401 - 501 only with 402 shown separately below; closed-year P&L excludes `year_end_close`; annual cash flow separates actual flows from `cash_session` reconciliation adjustments and reconciles physical-count/derived balances; inventory valuation is historical book value from movements and never physical; AR report separates ledger control, credit-sales records, and dated recoverable advances with the mandatory Arabic disclosure; AP report uses dated payments up to year-end; ratios include formula, sources, result or unavailable reason, explanation, and data-quality warning with all guards; checklist and anomaly warnings add no new closing blockers.
- **UI and export:** `src/views/AnnualReportsView.vue` (fiscal-year selector, report cards, KPIs, warnings, section tables, charts, ratio cards, auxiliary proxy, CSV export with UTF-8 BOM, report and package print), periodic/annual tabs in `src/views/ReportsView.vue`, checklist summary/detail in `src/views/FiscalYearsView.vue`, Arabic strings in `src/i18n/ar.js`, styles and print rules in `src/style.css`, CSV helpers in `src/utils/reportUtils.js` and `src/utils/format.js`.
- **No schema migration** was needed; existing accounting records, closing behavior, fiscal-year locks, and the existing 105-test baseline were preserved.
- **Tests:** `tests/annual-foundation.test.mjs`, `tests/annual-statements.test.mjs`, `tests/annual-control.test.mjs`, `tests/annual-ratios.test.mjs`, `tests/annual-performance.test.mjs`, `tests/annual-package.test.mjs`.

---

# Feature: Pricing Analysis — «تحليل التسعير» (Completed 2027-01-01)

## Goal

Add a simple, standalone **Pricing Analysis** feature («تحليل التسعير») to the offline Arabic RTL application. The user enters a product name, a proposed selling price (NIS), and an estimated raw-material cost (NIS); the system calculates the material cost percentage and color-codes it, and can optionally save multiple analysis scenarios and delete them.

This feature is **ANALYSIS ONLY**. It must never create, modify, or delete any accounting data, and it must not be linked to real system costs or COGS in this first version. The system remains fully offline with Arabic RTL UI and the existing Vue 3 + Vite + Tauri + SQLite + `src-core` architecture.

## Strict constraints

1. Never create, modify, or delete journal entries, inventory movements, cash, sales, purchases, expenses, wastage, liabilities, or any other accounting record.
2. Do not modify any existing table, service, report, command, or permission in a way that affects current functionality. All changes to existing files are strictly additive.
3. No automatic journal entries and no inventory effects.
4. No link to COGS (501), Inventory (104), sales, purchases, or any real cost from the system in this version.
5. All calculations live in the frontend or in a completely isolated new core service.
6. Create a new table only if needed, using safe migration (`CREATE TABLE IF NOT EXISTS`).
7. Fully offline, Arabic UI, full RTL, consistent with existing architecture and UI patterns.

## Proposed database table

Append to `src-core/db/schema.sql` (executed on every startup, so existing databases receive the table safely; no `ALTER TABLE`, no change to `src-core/db/connection.js`):

```sql
CREATE TABLE IF NOT EXISTS pricing_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_name TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
  selling_price_agorots INTEGER NOT NULL CHECK (selling_price_agorots > 0),
  material_cost_agorots INTEGER NOT NULL CHECK (material_cost_agorots >= 0),
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_pricing_analyses_created
  ON pricing_analyses(created_at DESC, id DESC);
```

- Monetary amounts are stored as integer agorots (1 NIS = 100 agorots), matching every other table.
- The percentage and color level are **not stored**; they are always derived from the two amounts so they can never become stale.
- Selling price must be > 0 (prevents division by zero); material cost may be 0 and may exceed the selling price.
- Deletion is a real delete of an analysis-only row; no accounting table references `pricing_analyses`.
- `created_by_user_id` is optional metadata only; no effect on users or accounting.

## Calculation and validation rules

- Formula: `percentage = (materialCost ÷ sellingPrice) × 100` (displayed to 2 decimals, Arabic formatting).
- Classification uses exact integer arithmetic (no floating-point boundary errors):
  - **Green:** less than 28% (`material × 100 < 28 × price`)
  - **Yellow:** 28% – 35% inclusive (`28 × price ≤ material × 100 ≤ 35 × price`)
  - **Red:** above 35% (`material × 100 > 35 × price`)
- Arabic validation in the core layer: product name required after trimming (max ~120 chars); selling price required, > 0, max 2 decimals; material cost required, ≥ 0, max 2 decimals.
- A dedicated non-negative amount parser lives inside the new pricing service (`nisToAgorots` in `helpers.js` rejects 0 and must not be modified).
- `create` and `list` return the computed percentage and color level for each row.

## Commands and permissions (additive)

- New isolated service `src-core/services/pricing.js` exposing save, list, and delete (no imports from journal/inventory/cash/reports).
- Register in `src-core/index.js` (API methods and `COMMAND_MAP`):
  - `list_pricing_analyses`
  - `create_pricing_analysis`
  - `delete_pricing_analysis`
- Add the three commands to `src-core/auth/permissions.js` without changing any existing command's access.
- Proposed role access (to confirm): **owner** and **accountant** can view, save, and delete; **read-only** can view only. Sidebar item visible to all authenticated roles, consistent with «التقارير».
- No business `process_log` events are added; only the dispatcher's existing generic failure/success logging applies, and no raw payloads are logged.

## UI structure (Arabic RTL)

- New sidebar item **«تحليل التسعير»** after «التقارير» (with its own icon).
- Page title «تحليل التسعير» with a short note that it is an indicative analysis only and is not linked to accounting figures.
- Entry form: «اسم المنتج», «سعر البيع المقترح (شيكل)», «تكلفة المواد الخام التقديرية (شيكل)».
- Live result panel: percentage, colored badge (أخضر / أصفر / أحمر) with Arabic label, and a legend of the three ranges.
- Actions: «حفظ التحليل» (disabled until inputs are valid), «تفريغ الحقول».
- Saved scenarios table (newest first): product name, selling price, material cost, cost percentage with colored chip, saved date, delete button with confirmation modal.
- Empty state when no analyses are saved; toast feedback; all strings in `src/i18n/ar.js`; reuse existing components and styling conventions.
- New CSS classes are prefixed (`pricing-`) and appended to `src/style.css`; no existing styles changed.

## Files to create

- `src-core/services/pricing.js` — isolated service: validation, save, list, delete, pure calculation/classification helper.
- `src/views/PricingView.vue` — Arabic RTL page (form, live result, saved scenarios table).
- `src/utils/pricing.js` — pure frontend helper for live preview while typing.
- `tests/pricing.test.mjs` — isolated tests (migration, CRUD, validation, thresholds, permissions, no accounting side effects).

## Files to modify (strictly additive)

- `src-core/db/schema.sql` — append the new table and index only.
- `src-core/index.js` — import pricing service, add three methods and three `COMMAND_MAP` entries only.
- `src-core/auth/permissions.js` — add the three new commands only.
- `src/i18n/ar.js` — append `pricingView` strings and one `nav` entry.
- `src/components/Icon.vue` — add one new icon.
- `src/components/Sidebar.vue` — allow the new nav key for permitted roles.
- `src/App.vue` — import/register `PricingView`, add `pricing` to `VIEW_COMPONENTS` and role-visible module lists.
- `src/style.css` — append pricing-specific styles only.
- `README.md` / `agent.md` — short documentation update per the synchronization rule.

**Not touched:** `src-core/db/connection.js`, `src-core/accounting/journal.js`, `src-core/db/accounts.js`, every existing service (sales, purchases, cogs, wastage, expenses, funding, withdrawals, liabilities, cash, fiscal-years, reports, annual reports, dashboard, backup, auto-backup, settings, auth), all existing tables and reports, and the Rust/Tauri layer.

## Isolation from accounting logic

- The service only reads/writes `pricing_analyses`; it never imports accounting/journal/inventory/cash modules.
- No journal postings, no account codes (501/104), no inventory movements, no cash sessions, no `process_log` business events.
- No foreign keys or references to accounting tables; deleting a row touches only `pricing_analyses`.
- Saving/deleting triggers no automatic effects anywhere else in the system.
- The frontend can only mutate through the three new commands and never calls existing write commands.
- Full-database backups include the new table automatically; restoring an older backup recreates it empty at next startup via `schema.sql` (no backup code change).

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| `schema.sql` edit breaks existing DB startup | Append-only `CREATE TABLE IF NOT EXISTS`; test opening a simulated older DB and verify existing tables/data unchanged. |
| New commands denied (`roleCanRun` rejects unknown commands) or over-permitted | Register in both `COMMAND_MAP` and `permissions.js`; test every role. |
| Role module lists are hard-coded in `App.vue` and `Sidebar.vue` | Update both together and verify consistency. |
| Floating-point threshold errors at exactly 28% / 35% | Integer cross-multiplication classification; boundary tests (27.99 green, 28.00 yellow, 35.00 yellow, 35.01 red). |
| Material cost of 0 rejected or price 0 division by zero | Dedicated parser allowing 0 cost; DB and service enforce price > 0. |
| Accidental deletion | Confirmation modal before delete; delete restricted to `pricing_analyses` only. |
| Arabic RTL / style regressions | Only new `pricing-`-prefixed CSS and a new `ar.js` section; no edits to existing styles or strings. |
| Existing test regression | Existing services untouched; run full `npm test` (current baseline 134/134) plus new pricing tests including a before/after check that journal, inventory, and cash rows and the trial balance are unchanged. |

## Implementation order (after approval)

1. Schema table + isolated service + core tests (including threshold boundaries and no-side-effect checks).
2. Command registration + permissions + permission tests.
3. Frontend helper, Arabic strings, view, sidebar/icon wiring.
4. Full `npm test`, Vite build check, docs update, and report files/results.

## Acceptance tests

- Opening a database (new or pre-existing without the table) creates `pricing_analyses` via `schema.sql` without altering any existing table or data.
- Saving an analysis stores trimmed product name and agorot amounts; listing returns computed percentage and color level; delete removes only the selected row.
- Validation rejects empty name, missing/zero/negative price, negative cost, and more than 2 decimals with Arabic errors and writes nothing.
- Color thresholds: < 28% green, 28%–35% yellow (both boundaries inclusive), > 35% red; display rounded to 2 decimals without misclassifying boundary cases.
- Saving and deleting analyses leaves all accounting tables (journal entries/lines, inventory movements, cash sessions/movements, sales, purchases, expenses, wastage, liabilities) unchanged; trial balance, P&L, and reports are identical before and after.
- Permission matrix: owner and accountant can view/save/delete; read-only can view but receives `PERMISSION_DENIED` on save/delete; existing commands keep their current permissions.
- UI is fully Arabic RTL with colored results and confirmation on delete; `npm test` and `npm run build:web` pass.

## Implementation completed (2027-01-01)

- **Status:** Implemented and verified. `tests/pricing.test.mjs` passes 6/6; full `npm test` passes **140/140**; `npm run build:web` succeeds.
- **Core:** `src-core/services/pricing.js` (isolated validation/save/list/delete + exact integer threshold classification and NIS→agorot parsing), `pricing_analyses` table appended to `src-core/db/schema.sql` with `CREATE TABLE IF NOT EXISTS`, and additive commands `list_pricing_analyses`, `create_pricing_analysis`, `delete_pricing_analysis` in `src-core/index.js` and `src-core/auth/permissions.js` (owner/accountant write; all roles view; read-only denied writes). No existing command, service, table, or permission changed; no accounting side effects.
- **UI:** `src/views/PricingView.vue` (Arabic RTL form, live percentage/color result, threshold legend, saved scenarios table with colored chips, confirmed delete modal, read-only notice), `src/utils/pricing.js` (pure live-preview helper), «تحليل التسعير» sidebar entry and icon in `src/i18n/ar.js`, `src/components/Icon.vue`, `src/components/Sidebar.vue` and `src/App.vue`, plus appended `pricing-`-prefixed styles in `src/style.css`.
- **Tests:** `tests/pricing.test.mjs` covers safe legacy migration, CRUD, derived percentage/level, exact 28%/35% boundaries (core and frontend helpers), Arabic validation errors, no-accounting-side-effect snapshots/health/trial-balance checks, and the role permission matrix.
- **High-precision material cost input (2027-01-01):** the material cost field only accepts up to 5 decimals (e.g. `0.00001` or `0.2`) while selling price stays at 2 decimals. Material cost is stored exactly in integer units of 1/100000 NIS (`pricing_analyses.material_cost_units`, with safe additive migration converting legacy agorot rows ×1000); calculations remain exact integer arithmetic.
- **Ingredient breakdown (2027-01-01):** the form now accepts multiple raw-material ingredient rows (name, optional quantity/unit e.g. «1 غرام», line cost up to 5 decimals); their costs are summed automatically into «تكلفة المواد الخام التقديرية (شيكل)» and drive the percentage/color. Ingredients are saved per analysis in `pricing_analyses.ingredients_json` (safe additive migration; legacy rows default to `[]`) and shown in the saved table.
- **Edit saved analyses (2027-01-01):** each saved scenario can be edited (product name, selling price, ingredient rows) via `update_pricing_analysis`; the UI loads the scenario into the form with «حفظ التعديلات» / «إلغاء التعديل». Permissions: owner/accountant update, read-only denied; still analysis-only with no accounting side effects. Full suite passes **143/143** and `npm run build:web` succeeds.
- **Recipe costing upgrade (2027-01-01):** ingredient lines now store quantity (up to 3 decimals) + unit (غرام/كغ/مل/لتر/قطعة/وحدة), unit price (up to 5 decimals) + price unit, and the line cost is computed automatically with same-family unit conversion (e.g. 200 غرام × 5₪/كغ = 1₪). Added batch yield (`batch_yield`, per-piece cost), per-piece packaging cost (`packaging_cost_units`), target material percentage (`target_percentage_bp`, default 30%), and derived profit metrics (per piece/batch profit, profit margin, total cost %, suggested selling price to hit the target). All new columns are additive in `pricing_analyses` with safe migrations; percentage/color rules remain per-piece material cost ÷ selling price with the same exact 28%/35% boundaries. Full suite passes **145/145** and `npm run build:web` succeeds.

---

# New Task: Pricing Analysis — Recipe Costing Upgrade (Completed 2027-01-01)

## Goal

Upgrade the standalone **«تحليل التسعير»** tool from a manual material-cost calculator into a practical recipe-costing estimator that helps the owner answer real pricing questions: how much does one piece cost, how much profit does it make, and what selling price is needed to hit a target material percentage. The feature remains **ANALYSIS ONLY**: it never creates, modifies, or deletes journal entries, inventory movements, cash, sales, purchases, expenses, wastage, liabilities, or any other accounting data, and stays fully offline with Arabic RTL UI.

## Implemented requirements

1. **Ingredient quantity × unit price with unit conversion:** each ingredient row accepts name, quantity (up to 3 decimals), used unit (`غرام` / `كغ` / `مل` / `لتر` / `قطعة` / `وحدة`), unit price (up to 5 decimals) and price unit. The line cost is computed automatically in the core and frontend preview with same-family conversion (mass, volume, count); mismatched families or unknown units are rejected. Example: `200 غرام × 5₪/كغ = 1₪`.
2. **Batch yield:** «عدد القطع في الدفعة (حبة)» divides the batch material total per piece; the percentage/color now uses **per-piece material cost ÷ selling price**, keeping exact integer boundaries 28% / 35% (`green < 28%`, `yellow 28%–35%` inclusive, `red > 35%`).
3. **Packaging cost per piece:** «تكلفة التغليف للقطعة (شيكل)» is added to total cost per piece and profit metrics while remaining separate from the material-cost percentage.
4. **Profit and pricing summary:** live cards show batch material total, material per piece, packaging per piece, total cost per piece, profit per piece, profit margin %, total batch profit, total cost %, and suggested selling price for the configured target material percentage (default 30%, rounded up to the nearest agora).
5. **Editing saved analyses:** saved scenarios keep full editability (product, selling price, yield, packaging, target %, ingredient rows) via `update_pricing_analysis`; legacy ingredient rows are converted into the new structured format when edited.
6. **Additive schema & safe migration:** `pricing_analyses` gains `batch_yield` (default 1), `packaging_cost_units` (default 0) and `target_percentage_bp` (default 3000) via additive migration in `src-core/db/connection.js`; existing rows keep working with no data loss.
7. **Validation:** Arabic errors for invalid yield (`INVALID_BATCH_YIELD`), packaging (`INVALID_PACKAGING_COST`), target percentage (`INVALID_TARGET_PERCENTAGE`), and ingredient quantity/unit/price issues (`INVALID_INGREDIENT`); writes are atomic and invalid updates leave the saved row unchanged.
8. **Isolation & permissions unchanged:** service only touches `pricing_analyses`; owner/accountant write, read-only view only; no accounting side effects.

## Key files

- `src-core/services/pricing.js` — unit definitions/conversion, structured ingredient storage, batch yield, packaging, target %, derived metrics and validation.
- `src/utils/pricing.js` — matching frontend live-preview helpers (`computeIngredientCostUnits`, `computePricingMetrics`, unit/quantity parsers).
- `src/views/PricingView.vue` — Arabic RTL form with ingredient quantity/unit/price rows, batch yield, packaging, target %, summary cards, and updated saved table.
- `src-core/db/schema.sql` / `src-core/db/connection.js` — additive columns and migration.
- `src/i18n/ar.js`, `src/style.css` — new Arabic strings and responsive pricing styles.
- `tests/pricing.test.mjs` — unit conversion, batch/packaging/profit/target calculations, validation, migration, edit, boundaries, isolation and permissions.
- `README.md`, `agent.md`, `projectTasks.md` — synchronized documentation.

## Acceptance tests (verified)

- `200 غرام × 5₪/كغ = 1₪`, volume and piece conversions work, and mismatched unit families are rejected.
- Batch yield calculates per-piece cost and keeps the exact 28%/35% classification boundaries.
- Packaging, profit per piece, profit margin, batch profit and suggested selling price match the core and frontend preview.
- New columns migrate safely onto legacy databases; saved rows remain readable/editable.
- Invalid yield/packaging/target/ingredient inputs return Arabic errors and leave data unchanged.
- No accounting side effects; role permissions unchanged.
- `tests/pricing.test.mjs` passes **11/11**; full `npm test` passes **145/145**; `npm run build:web` succeeds.

---

# Completed Update: Salaries Expense Category (Completed 2027-01-01)

## Goal

Expose employee salaries/wages as a first-class expense category in Expenses and reports, mapped to the existing chart-of-accounts **502 – الأجور (Wages)**, without changing accounting rules or existing data.

## Implemented

- Added expense category `salaries` with Arabic label **«الرواتب والأجور»**:
  - `src-core/db/accounts.js`: `EXPENSE_CATEGORY_ACCOUNT.salaries = 502` (`CODE.WAGES`) and `EXPENSE_CATEGORY_AR.salaries = 'الرواتب والأجور'`.
  - `src/i18n/ar.js`: added `expenseCategories.salaries`; the Expenses dropdown and rows use this map automatically.
  - `src-core/db/schema.sql`: `expenses.category` CHECK includes `'salaries'`.
- Safe migration `migrateExpensesCategorySalaries` in `src-core/db/connection.js`: SQLite cannot alter CHECK constraints in place, so the `expenses` table is rebuilt transactionally with all rows preserved and the `idx_expenses_date` index recreated. Existing databases are upgraded on open.
- Accounting behavior unchanged: cash salary expense posts **Dr 502 / Cr 101**; credit salary expense posts **Dr 502 / Cr accrued expense (2011)** and creates the standard accrued-expense liability; void/edit behave as before. 502 already appears in operating expenses, P&L, annual expense analysis and reports (Arabic category label included).
- Updated `scripts/seed-demo-data.mjs` demo category list and `tests/transactions.test.mjs` (all 12 categories + legacy CHECK migration test).
- Verification: `tests/transactions.test.mjs` passes 11/11; full `npm test` passes **146/146**; `npm run build:web` succeeds.

---

# Completed Feature: Fixed Assets & Owner Capital — «الأصول ورأس المال» (Completed 2027-01-01)

## Goal

Give the owner a way to record (a) new fixed assets such as ovens, refrigerators, and mixers, and (b) owner capital contributions, without distorting inventory or profit. Before this feature there was **no way to record an asset**: account **105 – المعدات** existed in the chart of accounts, Financial Position, trial balance, and the annual cash-flow investing classification, but no service or screen ever posted to it — Purchases always posted to Inventory (104) and Expenses always to expense accounts, so equipment was either inflating inventory or expiring as an instant expense. Cash capital did exist (`funding_type = owner_capital`, Dr 101 / Cr 301) but was buried inside «التمويل والدعم» mixed with loans and support.

## Implemented direction

- **One new Arabic RTL page «الأصول ورأس المال»** with two tabs, reusing the existing components, engines, and accounts (105, 101, 201, 301). No new accounts are added.
- **Tab 1 — الأصول الثابتة:** an asset register with Arabic form (date, asset name, supplier/contributor, cost, notes) and three acquisition types:
  - `cash_purchase` شراء نقداً من الصندوق → **Dr 105 / Cr 101**
  - `credit_purchase` شراء بالآجل → **Dr 105 / Cr 201** + one linked supplier liability (reusing `liability-link.js`)
  - `owner_contribution` مساهمة عينية من المالك → **Dr 105 / Cr 301** (equipment the owner already owns; no cash movement, never profit or sales)
- **Tab 2 — رأس المال:** a dedicated cash-contribution form delegating to the existing funding engine unchanged (`create_funding` with `owner_capital`, repayable 0 → Dr 101 / Cr 301), with its own register. Opening capital is recorded the same way, dated the accounting start date. Cards show cash contributions, in-kind contributions (from the asset register summary), and the 301 ledger balance as the authoritative total.
- **No depreciation, no asset disposal, and no full opening balance sheet in this version** (approved scope): assets stay at purchase cost in Financial Position (105) until a separately approved depreciation/disposal task. Pre-existing equipment can be recorded with date = accounting start date.

## Database and core service (implemented)

- New additive table `fixed_assets` in `src-core/db/schema.sql` (`CREATE TABLE IF NOT EXISTS` + date index; legacy databases upgrade safely on open, verified by migration test): `asset_date`, `asset_name`, `supplier`, `cost` (integer agorots > 0), `acquisition_type` CHECK (`cash_purchase`/`credit_purchase`/`owner_contribution`), `notes`, void fields, timestamps.
- New service `src-core/services/assets.js` mirroring purchases/funding: `createAsset`, `listAssets`, `updateAsset`, `voidAsset`, `assetsSummary` (count/total/cash/credit/contribution). All writes transactional; Arabic validation (`INVALID_ASSET_NAME`, `INVALID_ACQUISITION_TYPE`, amount/date errors); `assertDateEditable` enforces the closed daily-cash period and fiscal-year lock. Editing voids the old journal/linked liability and reposts inside one transaction (exactly one active journal remains). The register total always ties to the 105 ledger balance.
- Commands in `src-core/index.js` (`COMMAND_MAP` + API methods): `list_assets`, `create_asset`, `update_asset`, `void_asset`, `assets_summary`, with reference type `asset`.
- Permissions in `src-core/auth/permissions.js`: owner and accountant create/edit/void; **read-only can view the asset register only** (`list_assets`/`assets_summary` in the read-only set). The capital tab is hidden for read-only users because funding records require the accountant/owner role (unchanged `list_funding` permission); anonymous dispatch is rejected as before.

## Reporting integration (no report changes needed)

- Account 105 already flows into Financial Position and the trial balance; the annual cash-flow statement already classifies a 101 counterpart of 105 as investing outflows (`investing_assets`), verified by test. In-kind contributions have no 101 line and correctly stay out of cash flow; credit purchases are non-cash and also correctly excluded. The statement of changes in equity already picks up 301 movements from both cash and in-kind contributions.

## UI (implemented)

- `src/views/AssetsCapitalView.vue`: tabs «الأصول الثابتة» / «رأس المال», stat cards, entry forms with per-type Arabic accounting hints, register tables with totals and date filters (assets), edit-in-form, void-with-reason via `ReasonModal`, and a read-only notice (form hidden, actions removed) for read-only users. All strings in `src/i18n/ar.js` (`assetsCapital` section, `acquisitionTypes`/`acquisitionHints`, `referenceTypes.asset`, new nav entry **«الأصول ورأس المال»** placed after «الالتزامات والديون» so existing hard-coded nav indices are unchanged), new `assets` icon in `src/components/Icon.vue`, wiring in `src/App.vue` (`VIEW_COMPONENTS` + owner/accountant/read-only module lists) and `src/components/Sidebar.vue`, plus `liabilitySources.asset` label.

## Acceptance tests (verified)

- `tests/assets-capital.test.mjs` passes **12/12**: safe legacy migration; cash purchase Dr 105/Cr 101 with inventory (104), inventory items, and COGS untouched and register tied to 105; credit purchase Dr 105/Cr 201 with exactly one linked supplier liability that pays down normally and cash unchanged; in-kind contribution Dr 105/Cr 301 with no cash/liability effect (301 = cash + in-kind); edit credit→cash and back keeps one active journal, voids the old liability, and creates the new one once; void restores all balances (double-void rejected `NOT_FOUND`); invalid name/amount/type/date rejected with Arabic errors and nothing written; closed cash period rejected `PERIOD_CLOSED`; annual cash flow classifies the cash purchase as investing, excludes in-kind/credit, and reconciles (`ledger_difference = 0`); cash capital through funding still posts Dr 101/Cr 301 including an opening contribution dated the start date; permission matrix (read-only views register, denied writes and funding access, accountant writes, owner voids, anonymous `AUTH_REQUIRED`); command dispatch.
- Full suite: `npm test` passes **158/158**; `npm run build:web` succeeds. The Windows PC build was not re-run for this change.

## Files

- Created: `src-core/services/assets.js`, `src/views/AssetsCapitalView.vue`, `tests/assets-capital.test.mjs`.
- Modified additively: `src-core/db/schema.sql` (`fixed_assets` table), `src-core/index.js` (asset service import, API methods, five commands), `src-core/auth/permissions.js` (asset commands only), `src/i18n/ar.js`, `src/components/Icon.vue`, `src/components/Sidebar.vue`, `src/App.vue`, `README.md`, `projectTasks.md` (this section).
- Not touched: `src-core/db/connection.js`, `src-core/accounting/journal.js`, `src-core/db/accounts.js`, purchases/expenses/funding/withdrawals/liabilities/cash/fiscal-years/reports services and their journals, and the Rust/Tauri layer.

---

# Completed Update: Organized Sidebar Navigation — Grouped Sections & Accordion Dropdown Menus (Completed 2027-01-01)

## Goal

Make the sidebar navigation more meaningful and organized. It was a single flat list of 16 pages in one column, which was hard to scan. The pages are now grouped by the owner's workflow into Arabic section headings, and those headings are collapsible accordion dropdown menus, so the sidebar stays compact while every page remains one click away. The interface remains fully Arabic RTL; no routes, permissions, or accounting behavior change.

## Implemented groups (workflow order)

| Group key | Arabic heading | Pages |
|---|---|---|
| `main` | الرئيسية | لوحة التحكم |
| `daily` | العمليات اليومية | المبيعات، المشتريات، الهالك والفاقد، المصروفات |
| `finance` | التمويل والديون والأصول | التمويل والدعم، السحوبات، الالتزامات والديون، الأصول ورأس المال |
| `closing` | النقدية والإقفالات | إدارة النقدية، السنوات المالية |
| `reports` | التقارير والحسابات | التقارير، تحليل التسعير، دليل الحسابات |
| `system` | النظام | الإعدادات، إدارة المستخدمين |

## Implementation (frontend only)

- `src/i18n/ar.js`: added the ordered `navGroups` list (key + Arabic label) and a `group` field on each `nav` item. The `nav` array order is **unchanged** (several views rely on hard-coded `ar.nav[n]` indices for their titles), so grouping is purely presentational metadata. Also fixed the «إدارة المستخدمين» icon, which previously reused the settings gear.
- `src/components/Sidebar.vue`: renders each visible group as an accordion dropdown. The heading is a real `<button class="nav-section-toggle">` with `aria-expanded`/`aria-controls`; clicking toggles it and only one section stays open at a time. A watcher on the active page always opens the section containing it (including first load/hash deep links), and a small active dot on the heading marks the current page's section while it is collapsed. Role filtering is unchanged — sections with no visible page for the role (e.g. most groups for read-only users) are omitted entirely.
- `src/components/Icon.vue`: added the `chevronDown` icon (rotates 180° when its section is open) and a distinct `users` icon for «إدارة المستخدمين».
- `src/style.css`: `nav-section-toggle` / `nav-chevron` / `nav-active-dot` / `nav-sublist` (short expand animation) / `nav-subitem` (pages indented under their heading) styles, matching the existing sidebar palette and focus outlines.
- Not touched: `src/App.vue` routing/hash handling, `src/stores/app.js`, role module lists, all views, `src-core`, the database schema, and the Rust/Tauri layer. No backend commands were added or changed.

## Acceptance tests (verified)

- Grouping check: every one of the 16 nav keys appears in exactly one group, and flattening the groups reproduces the original `ar.nav` order exactly (so `ar.nav[n]` titles in Sales/Purchases/Expenses/Funding/Withdrawals/Liabilities views are unaffected).
- Accordion behavior verified in the running Vite preview: headings expand/collapse, the active page's section auto-opens on navigation and refresh, and other sections close.
- Full suite: `npm test` passes **158/158**; `npm run build:web` succeeds.

## Files

- Modified: `src/i18n/ar.js` (`navGroups` + per-item `group`, users icon name), `src/components/Sidebar.vue` (grouped accordion rendering + open-section state), `src/components/Icon.vue` (`chevronDown`, `users`), `src/style.css` (dropdown styles), `projectTasks.md` (this section), `README.md` (matching section).

---

# New Task: Security Hardening After Code Audit (Approved 2027-01-02)

## Goal and rules

Apply only the approved audit fixes, one at a time, on branch `security/fix-1-2-git-devbridge`. The audit was read-only; implementation must preserve all accounting rules, permissions, and journal integrity. Never print a full secret, never use production data for tests, and stop after each fix to report changes and test results. History rewriting and force-push require separate explicit owner approval.

## Fix 1 — Git/`Backup` containment (implemented; history rewrite pending approval)

### Implemented

- `scripts/commit-build.mjs`: removed `git add -A`. The postbuild snapshot now commits **only files already explicitly staged** by a developer (`git diff --cached --name-only`), never stages anything itself, and refuses to commit (without failing the build) when a blocked path is staged: `Backup`, `backups/`, `*.sqlite*`, `*.db`, `*.bak`, `*.dpapi`, `auth-secrets*`, `.env*` (except `.env.example`), `node_modules/`, `dist/`, `src-tauri/target/`. Untracked files can never be swept into a build commit.
- `.gitignore`: added `*.sqlite-journal`, `*.db`, `.env`, `.env.*` (with `!.env.example`), `auth-secrets.dpapi`, `*.dpapi`, `Backup`, and `backups/`. Note: ignore rules do not untrack an already-tracked file; `Backup` remains tracked until the approved history-removal step below.

### `Backup` inspection (temporary copy only; names/counts only)

A copy of the tracked `Backup` file was inspected read-only outside the project. No row contents were read or shown. Tables and row counts:

```text
accounts: 33
cash_sessions: 11
cogs_entries: 12
cogs_entry_lines: 24
expenses: 36
funding: 4
inventory_items: 5
inventory_movements: 95
journal_entries: 246
journal_entry_lines: 492
liabilities: 33
liability_payments: 5
purchase_items: 71
purchases: 48
sales: 109
settings: 7
withdrawal_settlements: 4
withdrawals: 24
```

There are **no `users`, `refresh_tokens`, or `auth_audit_log` tables** in this snapshot, so it predates local authentication and contains no password hashes. The counts closely match the deterministic `scripts/seed-demo-data.mjs` pattern (5 seed items; 48 purchases; 36 expenses; 24 withdrawals; 11 month-end cash sessions), which suggests demo-seeded data — but contents were not inspected, so the owner must confirm before treating it as harmless.

### History search (all refs)

- Refs scanned: local `main`, `backup/pre-email-fix`, the working branch, and `origin/main`; **no tags**; 98 revisions.
- Unique DB-like/secret-store paths across all reachable history: only `Backup` (303104 bytes, blob `f13e8ee`). No `*.sqlite*`, `*.db`, `*.bak`, `*.dpapi`, `.env*`, or `auth-secrets` paths were found.
- Secret-pattern scan across all 98 revisions (private keys, GitHub tokens, AWS keys, assigned signing-key hex, Slack/OpenAI-style tokens): **none found**. Only pattern names and file presence were reported; no values were printed.

### Pre-rewrite backup (done, permanent location; rewrite NOT executed)

The mirror copy and the inspected `Backup` copy were moved out of Temp to a permanent folder outside the project, `D:\agent\zitona-history-backup-20270102\`:

- `mirror.git` — full mirror clone (`git clone --mirror --no-hardlinks`), refreshed after Fix 1+2 commit `a100ed8` so it contains 99 revisions including the new security commit; `Backup` blob present; `fsck` clean.
- `Backup-copy.sqlite` — the temporary inspected copy (SHA-256 verified identical to the tracked `Backup`, 303104 bytes).

```powershell
$perm = 'D:\agent\zitona-history-backup-20270102'
git clone --mirror --no-hardlinks . (Join-Path $perm 'mirror.git')
git -C (Join-Path $perm 'mirror.git') fetch --no-tags 'D:\agent\zitona' '+refs/heads/*:refs/heads/*'
git -C (Join-Path $perm 'mirror.git') rev-list --all --count   # 99, includes a100ed8
```

### Every branch containing `Backup` (checked 2027-01-02)

All of these have `Backup` at their tip **and** in their history, so all must be rewritten (only `main` exists on GitHub):

| Ref | Tip | Last `Backup` commit |
|---|---|---|
| `refs/heads/main` | `88bc58f` | `a7dd8e6` (2026-12-30) |
| `refs/remotes/origin/main` (+ `origin/HEAD`) | `88bc58f` | `a7dd8e6` |
| `refs/heads/security/fix-1-2-git-devbridge` | `a100ed8` (Fix 1+2 commit) | `a7dd8e6` |
| `refs/heads/backup/pre-email-fix` | `8ebf145` | `b16d6bb` (2026-12-30, separate same-timestamp commit) |

No tags exist. Expected pre-rewrite `origin/main` tip for the lease: `88bc58f7b448163366a3008cbd33677e075d2626`.

### Trial rewrite on a fresh clone (done; real repo untouched)

`git-filter-repo` 2.47.0 was run **only** in a disposable clone outside the project (`rewrite-trial-clone`, cloned from a disposable bare `trial-origin.git` inside the same permanent folder), never in the working folder. The fresh clone included the new commit. Results:

- Rewritten refs: `main` → `8b3cae5`, `security/fix-1-2-git-devbridge` → `fd97fd6` (same “stop build hook…” subject), `backup/pre-email-fix` → `0e18768`.
- `git rev-list --all --objects` contains no `Backup` path; `git fsck --strict` clean.
- Lease check passed: after re-adding the trial origin, `git push --dry-run --force-with-lease=refs/heads/main:88bc58f7b448163366a3008cbd33677e075d2626 origin refs/heads/main:refs/heads/main` reported `88bc58f...8b3cae5 main -> main (forced update)` and left the trial origin unchanged. No real remote was contacted for a push.

### Exact history-rewrite commands — DO NOT RUN without owner approval

```powershell
# 0) Confirm the permanent mirror + Backup copy exist and the tree is clean
#    (apart from the Fix 1+2 commit a100ed8 on the security branch).
git status --porcelain
git -C 'D:\agent\zitona-history-backup-20270102\mirror.git' rev-list --all --count

# 1) Rewrite ALL refs in the REAL working repo (removes Backup everywhere).
python -m git_filter_repo --path Backup --invert-paths --force

# 2) filter-repo removes the origin remote by design; re-add the GitHub URL,
#    then force-push main WITH LEASE against the expected old tip, e.g.:
git remote add origin <repo-url>
git push --dry-run --force-with-lease=refs/heads/main:88bc58f7b448163366a3008cbd33677e075d2626 origin refs/heads/main:refs/heads/main
git push --force-with-lease=refs/heads/main:88bc58f7b448163366a3008cbd33677e075d2626 origin refs/heads/main:refs/heads/main

# 3) Push the rewritten security branch as a NEW remote branch (no lease
#    needed while it does not exist on GitHub), after owner approval:
git push -u origin security/fix-1-2-git-devbridge

# 4) Verify and coordinate: no Backup object remains anywhere; every old
#    clone must be deleted and re-cloned (never merge/pull old history).
git rev-list --all --objects | Select-String '(^| )Backup$'
npm test
```

The local `backup/pre-email-fix` branch is rewritten locally by step 1; it has no GitHub counterpart and must not be force-pushed unless separately approved. If the GitHub repository is public, also ask GitHub Support to purge cached views/refs and check forks. If a future inspection shows real credentials in any removed file, revoke and replace them — deleting them from code is not enough.

### Fix 1 tests

- New `tests/commit-build.test.mjs` (2 tests): failed before the fix (untracked `.env`/`Backup` were committed by `git add -A`; a staged `Backup` was committed), passes after: only explicitly staged safe files are committed, and a staged blocked path is refused with no new commit.

## Fix 2 — Dev bridge secret + origin allowlist (implemented)

### Implemented

- `server/dev-bridge.mjs`: generates a random per-run secret (`AZ_DEV_BRIDGE_SECRET` may supply the same value to both dev processes; otherwise a fresh 32-byte hex secret is generated and written mode `0600` to a per-user temp file, overridable with `AZ_DEV_BRIDGE_SECRET_FILE`, and removed on exit). Every data endpoint (`/api`, `/dev-session/token`, `/dev-session/clear`, `/health`) requires header `x-az-dev-bridge-secret`, compared in constant time via SHA-256 digests. CORS allows only `http://127.0.0.1:5173` and `http://localhost:5173` (no `*`); other origins get `403`, missing/wrong secret gets `401`. `/health` now returns only `{ "ok": true }` — the database path is never exposed by the endpoint.
- `vite.config.js`: the `/api` and `/dev-session` dev proxies inject the secret header server-side from the env/temp file, so the browser frontend never sees the secret.
- `src/api/bridge.js`: dev-session requests now use relative paths through the Vite origin instead of calling the bridge cross-origin directly. Direct bridge calls without the secret fail closed (`401`); the packaged Tauri path is unchanged.

### Fix 2 tests (temporary DB + fake account only)

- New `tests/dev-bridge-security.test.mjs` (5 tests): failed before the fix (no secret mechanism existed); passes after — `/api` rejects missing/wrong secret (`401`), rejects a disallowed origin even with the correct secret (`403`), allows the Vite origin with the secret, `/health` returns exactly `{ok:true}` with no path, dev-session token set/get/clear are protected, and CORS preflight is answered only for the allowed origin.
- End-to-end manual check (temporary DB): browser-origin request → Vite proxy → bridge returned `200` for `/api` and `/dev-session/token`; direct bridge request without the secret returned `401`.

## Point 12 re-check — duplicate requests (proven, then fixed in Step 3 below)

Temporary-database proof with a fake owner (sequential retries and two concurrent CLI processes, as two simultaneous `db_call` invocations), before the fix:

- Two identical `create_sale` calls: both succeeded → 2 sales.
- Two identical `create_expense` calls: both succeeded → 2 expenses.
- Two identical partial `record_liability_payment` calls (1000 of 10000 agorots): both succeeded → paid total duplicated within the remaining balance (overpayment beyond the remaining balance is still rejected).
- Two concurrent CLI processes with the same sale payload: both succeeded → sales went from 2 to 4.

Conclusion at proof time: integrity was preserved (transactions, balanced journals, no double-active journal), but there was no idempotency key, so any request reaching the core twice created a second business record. Form `saving`-disabled buttons mitigated only a simple single-tab double-click.

### Step 3 implemented — idempotency keys for all money/stock creations

- New additive table `idempotency_keys` in `schema.sql` (`CREATE TABLE IF NOT EXISTS`, unique `(command, actor_user_id, idempotency_key)`), plus `src-core/services/idempotency.js` (key validation 8–128 chars, canonical SHA-256 request hash excluding the key/actor fields, conflict error `IDEMPOTENCY_KEY_CONFLICT` in Arabic).
- Covered creation commands, checked and recorded **inside each service's existing `BEGIN IMMEDIATE` transaction** so concurrent processes serialize and the second returns the original record: `create_sale`, `create_purchase`, `create_cogs_entry`, `create_wastage_entry`, `create_expense`, `create_funding`, `create_asset`, `create_withdrawal`, `settle_withdrawal`, `create_liability`, `record_liability_payment`, `close_cash_session`. Updates/voids are unchanged (voiding twice already rejects; edits repost exactly once).
- The dispatcher (`src-core/index.js`) injects the authenticated actor id as an internal field for these commands. Frontend keys are per **user intent**, not per `call()`: `src/api/bridge.js` exports `createFormIntent()`; every creation form/modal holds one intent from when it opens and sends `intent.withKey(payload)` on each attempt, rotating only on confirmed success (form reset) or discard/new entry. Editing after a *definitive* failure keeps the key (nothing stored, edited payload proceeds); editing after a *lost-response* success keeps the key too, so the core rejects the changed payload with `IDEMPOTENCY_KEY_CONFLICT` and creates nothing — forms then refresh, reset (new key), and never auto-resend the edit under a fresh key. No key sent = legacy behavior for direct API/CLI callers. Different keys with identical payloads remain two intentional records — a key identifies one client intent, not content.
- Tests: new `tests/idempotency.test.mjs` (4 tests, failed 0/4 before): sequential duplicate sale returns the same id (count stays 1), key reuse with a different amount is rejected `IDEMPOTENCY_KEY_CONFLICT`, purchase + COGS duplicates move stock once, duplicate partial payment pays once (remaining balance reduced once), and two concurrent CLI processes with the same key both succeed with the same record id (count stays 1).

## Owner-only combined close and dev-bridge first-owner block — implemented

### `allow_skipped_days` bypass — owner-only combined close (implemented)

Implemented exactly as proposed below, with one refinement: the rejection code is the new `COMBINED_CLOSE_OWNER_ONLY` (Arabic message naming the skipped dates). The client boolean is now ignored entirely in `src-core/services/cash.js`; the dispatcher passes the authenticated user to `closeCashSession(db, data, actor)` and only `role === 'owner'` may close over skipped days. In-process trusted callers (tests, `scripts/seed-demo-data.mjs`) pass `{ role: 'owner' }` explicitly. `CashView.vue` no longer sends the boolean and also blocks non-owner combined closes in the UI. Tests: `tests/cash-combined-owner.test.mjs` (accountant + `allow_skipped_days:true` rejected atomically, accountant normal close unaffected, owner succeeds even with `allow_skipped_days:false`).

### First-owner race — dev-bridge block (implemented)

Implemented exactly as proposed below: `server/dev-bridge.mjs` rejects `auth_create_initial_owner` over HTTP with `403 DEV_BRIDGE_SETUP_FORBIDDEN` (Arabic desktop-app-only message) even with the per-run secret and allowed Vite origin; the core/Tauri channel is unchanged. Test added in `tests/dev-bridge-security.test.mjs` (blocked over HTTP leaving `needs_setup=true`, direct core creation still works, login + dev-session flow unaffected).

## Original proposals (for reference)

### `allow_skipped_days` bypass — simplest safe solution: owner-only combined close

Current flaw: `closeCashSession` trusts the client-sent boolean `allow_skipped_days` (`src-core/services/cash.js`), so any accountant API caller can set it directly and bypass the UI confirmation naming the skipped days.

Simplest safe fix (no new table/token):

1. Ignore/remove trust in the payload boolean in the core. When `skipped_unclosed_days` is non-empty, allow the close **only if the authenticated role is `owner`**; accountant (and any direct caller without an owner session) is rejected atomically with the existing Arabic skipped-days error.
2. Keep the UI checkbox/warning for owner UX, but authority becomes the server-checked role, not the flag. Normal (non-combined) cash closing stays owner+accountant as today.
3. Tests: accountant + flag → rejected, nothing written; owner → combined close succeeds and locks the skipped days; normal close unchanged for both roles.

Trade-off: a combined close needs the owner present. For this solo-owner shop that is acceptable and far simpler than a confirmation-token table; revisit the token only if the accountant must independently perform combined closes.

### First-owner race — simplest safe solution: setup only through the trusted local app channel

Core correctness is already sound: two concurrent first-owner creations are serialized by `BEGIN IMMEDIATE` and the second sees an existing user. The exposure is reachability of the unauthenticated setup command before the owner runs first setup.

Simplest safe fix (no new token plumbing):

1. Keep the transactional exactly-once guard in the core unchanged.
2. Block `auth_create_initial_owner` at the **dev bridge HTTP layer** entirely (reject with an Arabic “setup only in the desktop application” error). Browser/dev never creates the first owner; first setup happens only in the packaged Tauri app on the owner's own PC (the physical-access channel already trusted by the local threat model), with the bridge per-run secret from Fix 2 gating everything else.
3. Tests: HTTP setup attempt rejected even with bridge secret on an empty temp DB; Tauri-path setup (core command) still creates exactly one owner; second setup still rejected.

Residual risk: another process running as the **same Windows user** on an unlocked, not-yet-configured PC could still race setup locally — the documented local-desktop boundary. If the PC is shared between Windows accounts, upgrade to the stronger variant: per-launch setup token generated by the Tauri launcher, passed to the core via environment like the signing key, and required by `auth_create_initial_owner`. Decision needed from the owner: single-owner PC (simple option sufficient) or shared PC (token variant).

## Verification for this task

- `tests/commit-build.test.mjs`: 2/2 pass (failed 0/2 before Fix 1).
- `tests/dev-bridge-security.test.mjs`: 6/6 pass (5 Fix-2 tests + first-owner HTTP block).
- `tests/idempotency.test.mjs`: 4/4 pass (failed 0/4 before Step 3); double and concurrent requests on a temporary DB create exactly one record.
- `tests/frontend-idempotency.test.mjs`: 4/4 pass through the real `src/api/bridge.js` `call()` path — concurrent double-click + repeated submit with one intent create exactly one sale, retry after a dropped response returns the original record (exactly one), editing after a definitive failure succeeds once under the same intent, editing after a lost-response success is rejected `IDEMPOTENCY_KEY_CONFLICT` with nothing new created, and a rotated intent (new entry) with an identical payload creates a second intentional record.
- `tests/cash-combined-owner.test.mjs`: 2/2 pass (accountant combined rejected atomically; owner combined succeeds regardless of the client boolean).
- Full suite: `npm test` passes **176/176**.
- `npm run build:web` succeeds.
- Committed: Fix 1 + Fix 2 as `a100ed8` on `security/fix-1-2-git-devbridge` (explicit file list only, not pushed). Step 3 idempotency (per-intent frontend keys), owner-only combined close, and the dev-bridge first-owner block are implemented in the working tree and left **uncommitted** for review, per instruction.
- Not done and requiring separate approval: Git history rewrite/force-push (trial in a disposable clone only, lease dry-run passed; **not run**), committing Step 3, and any PC installer build.

# Completed Update: Money-change Audit, CSV/CSP, Error Messages & Input Limits (2027-01-02)

- **Money-change audit trail:** new append-only `money_audit_log` table in `src-core/db/schema.sql` (actor id + username/display-name/role snapshot, command, reference type/id, status, Arabic summary, whitelisted details JSON; `BEFORE UPDATE`/`BEFORE DELETE` triggers abort with `MONEY_AUDIT_APPEND_ONLY`). New `src-core/services/money-audit.js` (`recordMoneyChange`, `listMoneyAudit`). The command dispatcher (`src-core/index.js`) records a row after every successful financial/stock mutation (`create/update/void` for sales, purchases, expenses, funding, assets, withdrawals, liabilities, liability payments; COGS, wastage, withdrawal settlement, cash-session close, fiscal-year close, restore backup) with the authenticated actor. New owner-only `list_money_audit` command (`src-core/auth/permissions.js`); Settings UI shows the owner-only read-only log with time, user, operation, amount, reference. No clear/edit API.
- **CSV formula injection:** `reportToCsv` in `src-core/services/reports.js` prefixes string cell values starting with `=`, `+`, `-`, `@`, tab, or CR with `'`; numeric values (including negative numbers) are unchanged.
- **CSP:** `src-tauri/tauri.conf.json` now sets a restrictive production `csp` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`) and a separate `devCsp` allowing Vite HMR WebSocket/HTTP on 127.0.0.1:5173 and local bridge port 47821.
- **Error hardening:** raw `new Error` in reports replaced with Arabic `AppError` codes (`INVALID_DATE_PRESET`, `UNKNOWN_REPORT`); dispatcher no longer returns raw internal error messages (`INTERNAL_ERROR` returns generic Arabic text); CLI returns generic Arabic `BAD_REQUEST` for malformed JSON and generic error for unexpected failures; auto-backup and annual-report errors no longer append raw technical messages; annual-report unknown-key errors no longer echo the key.
- **Input limits:** shared `MAX_TEXT_LENGTH = 500` enforced by `normalizeText` (`TEXT_TOO_LONG`), shared `MAX_LIST_ITEMS = 200` enforced by `assertListLimit` (`TOO_MANY_ITEMS`) for purchase/COGS/wastage lines and pricing ingredients, dispatcher request JSON limit (`PAYLOAD_TOO_LARGE`, 200 KB), CLI stdin limit (1 MB), generic command lookup/echo hardening.
- **Tests:** new `tests/security-hardening-audit-csv-csp.test.mjs` (4 tests) covers money audit actor snapshots/append-only/permissions, CSV formula guard with negative numbers, CSP config, Arabic errors, text/list/payload limits, and CLI malformed JSON. Full suite: `npm test` passes **180/180** (39 suites). `npm run build:web` succeeds.
- **Dependency audits:** `npm audit` -> found 0 vulnerabilities. `cargo audit` could not run because `cargo-audit` is not installed in this environment; nothing was installed and no registry/advisory data was checked yet.
- Working tree changes are left uncommitted for review.

# Follow-up Update: Transactional Money Audit, Full Audit Coverage & Frontend CSV Guard (2027-01-02)

- **Audit inside money-change transaction:** `withTransaction` now supports nested savepoints (`src-core/db/connection.js`); the dispatcher wraps every money/stock handler and its `money_audit_log` insert in one outer transaction (`src-core/index.js`). If the audit insert fails, the whole change rolls back and the command returns Arabic `MONEY_AUDIT_FAILED` (`src-core/errors.js`). `restore_backup` replaces the database file itself, so its audit row is appended to the freshly restored database after restore.
- **Idempotent retries:** the dispatcher detects a matching completed `idempotency_keys` row before running a create command and skips a second audit row for the replay.
- **Tests:** `tests/security-hardening-audit-csv-csp.test.mjs` now covers rollback on audit failure for sale/purchase create, sale update/void, all create/edit/void/close mutation commands with actor snapshot verification (accountant vs owner), and retry-with-same-idempotency-key logging once.
- **Frontend CSV exports:** `csvEscape` in `src/utils/reportUtils.js` now applies the same formula-injection guard to both `buildReportCsv` and `buildAnnualReportCsv` (all frontend CSV exports), preserving plain negative numeric strings.
- Full suite: `npm test` passes **183/183** (39 suites). `npm run build:web` succeeds.
- Working tree changes remain uncommitted.

# Follow-up Update: Login Hardening, Backup Folder ACLs & Release-Artifact Checks (2027-01-02)

- **Stronger password hashing:** `src-core/auth/password.js` now hashes new/updated passwords with versioned scrypt v2 (`N=2^17`, `r=8`, `p=1`, 128 MiB work factor, 16-byte random salt, 64-byte hash). Existing v1 hashes (`N=2^14`) still verify and are transparently re-hashed to v2 on the next successful login; `changePassword` and user creation use v2. The stored `users.password_version` selects the parameters.
- **Anti-enumeration login:** all credential failures (unknown username, inactive user, wrong password, locked account, malformed input) return the exact same `INVALID_CREDENTIALS` Arabic message. Unknown/inactive usernames and malformed inputs run dummy scrypt work, and failed verifications burn both v2 and v1 work so response timing does not reveal whether a username exists or a legacy hash is present. Locked accounts still verify the supplied password before returning the generic error.
- **Windows automatic-backup folder permissions:** `src-core/services/auto-backup.js` exports `hardenBackupFolderPermissions` and applies it before scheduled backup creation: on Windows it resets and restricts the backup folder ACL to the current user's SID, `SYSTEM`, and `Administrators` (removing inherited `Authenticated Users`/`Users` grants). Applied to the existing `C:\Backup` folder and its three existing automatic backup files; verified ACLs now contain only those three principals. `%LOCALAPPDATA%\AlZaytouna` and its database/DPAPI files were already restricted to the current user, `SYSTEM`, and `Administrators`.
- **Bundled Node runtime check:** `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe` is Node `v26.15.1`, validly Authenticode-signed by OpenJS Foundation (Microsoft timestamp), and its SHA-256 `B1ACE379282A421FDD144E7B4B6870BEC23DABA268F8919E3405B307D7C5500E` matches both the installed Node and `node.exe` extracted from the official `node-v26.15.1-win-x64.zip` (zip SHA-256 checked against `nodejs.org/dist/v26.15.1/SHASUMS256.txt`).
- **Installer signing check:** `Al-Zaytouna Accounting_1.0.0_x64-setup.exe`, the MSI, and `al-zaytouna-accounting.exe` are **not digitally signed** (`Get-AuthenticodeSignature`: `NotSigned`); no code-signing certificate/thumbprint/sign command is configured in `tauri.conf.json`. Needs a trusted Windows code-signing certificate and Tauri signing configuration before release; not changed without a certificate.
- **`Backup` in old commits:** still present in reachable history (`a7dd8e6` / `b16d6bb` blob `f13e8ee`), removed from the current tree at `c3edf7f`. The prepared rewrite/force-push procedure remains **not executed** pending explicit owner approval (pre-rewrite mirror at `D:\agent\zitona-history-backup-20270102\`).
- **Tests:** `tests/auth.test.mjs` now checks v2 hashes, legacy v1 verification/upgrade, uniform errors/timing, and no lock/status leak; `tests/auto-backup.test.mjs` checks Windows ACL hardening. Full suite: `npm test` passes **186/186** (39 suites).
- Working tree changes are left uncommitted for review; no dependency changes, no history rewrite/force-push, and the real database was not modified.
