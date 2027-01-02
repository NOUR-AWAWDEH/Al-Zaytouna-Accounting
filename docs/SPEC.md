# Al-Zaytouna Accounting System — Specification

This document contains the current requirements and approved decisions for **Al-Zaytouna Pastries / Al-Zaytouna Accounting System**. It consolidates the original specification and the approved changes that followed it.

Related documents:

- [`TASKS.md`](TASKS.md) — open tasks, pending approvals, unanswered questions, and known code/requirements discrepancies.
- [`CHANGELOG.md`](CHANGELOG.md) — chronological record of approved work by date.
- [`SECURITY.md`](SECURITY.md) — security decisions, threat model, known risks, and limitations.
- [`archive/projectTasks.md`](archive/projectTasks.md) — the original project file, kept unchanged for historical reference.

> **Documentation status:** this file was produced by a documentation-only refactor. No application code was changed. Where the code and a requirement disagree, the difference is listed in `TASKS.md` rather than silently resolved here.

---

## 1. Project Information and Operating Constraints

You are a professional software engineer specializing in accounting systems and small-business management applications.

Your task is to develop a complete, locally operated accounting system for Al-Zaytouna Pastries.

The system must be practical, simple, and accounting-accurate. It is not intended to be an unnecessarily complex enterprise accounting application.

You must understand all the requirements below before starting development and follow the approved decisions.

- **Project Name:** Al-Zaytouna Pastries
- **Software Name:** Al-Zaytouna Accounting System
- **Business Type:** Small pastry and pizza shop
- **Ownership:** Sole proprietorship, managed by one person
- **Primary Currency:** Israeli New Shekel (NIS)
- **Interface Language:** Arabic, with full RTL support
- **Accounting Start Date:** January 1, 2026 by default; owner-editable manually in Settings (must not be later than the first recorded entry)
- **Target Environment:** Windows Desktop

Operating requirements:

- Must work completely offline.
- Must not require an external server.
- Must use a local database stored on the computer.
- All data must persist after closing the application or restarting the computer.

The final Windows application must open directly into a fully Arabic interface.

---

## 2. Mandatory Arabic UI Requirements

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

Authentication screens, validation messages, permission errors, setup, user management, and session controls must also be Arabic and RTL. Internal identifiers and role/permission keys may be English.

---

## 3. Approved Technology Stack and Architecture

Do not build the user interface using Python or create a web application that requires a browser.

Required technologies:

- Vue.js 3
- Vite
- JavaScript
- Tauri for packaging the application as a standalone Windows desktop application
- SQLite as the local database
- SQL for database management and queries

Proposed architecture:

- **Frontend:** Vue.js 3 + Vite
- **Desktop Runtime:** Tauri
- **Database:** SQLite

The database must be a real SQLite database, not IndexedDB or LocalStorage.

Separate the frontend, accounting logic, and database access layer.

There must be one unified source of truth for all financial data. Dashboard figures and reports must always be calculated from the same underlying database.

---

## 4. System Philosophy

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

---

## 5. Main System Modules

### 5.1 Dashboard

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

Additional approved dashboard behaviour:

- When unclosed cash days exist, show a persistent Arabic banner with a button opening the Cash page.
- Expose `unclosed_cash_days`, `unclosed_cash_count`, and `earliest_unclosed_cash_date`.
- Report a derived last close as an unverified estimate (`last_derived_balance`), never as actual cash.
- Show current and displayed fiscal-year status and warn when a prior fiscal year is eligible for closing, with a link to the fiscal-years page.
- Today's wastage, total wastage, and current-month wastage are computed from the database.

### 5.2 Sales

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

- Cash sales increase the cash balance.
- Credit sales increase Accounts Receivable and do not increase cash.

Sales product name (approved 2026-12-31):

- `product_name` is optional; existing sales remain valid with an empty value.
- It is validated/normalized when provided, stored on create, updated on edit, and preserved when omitted.
- Command payloads remain backward-compatible for callers that do not send it.
- Financial behavior is unchanged: product name is descriptive only and never alters journal entries, totals, or reports.
- UI: optional «اسم المنتج (اختياري)» field with no required marker; an «اسم المنتج» column showing names as an olive chip and empty names as a subtle «بدون اسم» badge; notes truncated with full text on hover and a muted dash when empty.
- Acceptance: creating a sale without a product name succeeds and stores `''`; creating with one trims/normalizes and stores it; editing other fields preserves the existing product name; clearing it sets it to empty. Existing databases migrate safely without data loss.

### 5.3 Purchases and Inventory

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
- Manual COGS consumption entries.

Manual COGS consumption:

- Manual COGS consumption entries are supported.
- There is no production or recipe-based inventory consumption tracking, so COGS (501) depends on manual entries and may be incomplete.
- A manual COGS entry reduces inventory, posts **Dr 501 / Cr 104**, updates P&L and Financial Position, validates available stock, and is corrected by voiding (no silent duplicate journal entries).
- Inventory movements include `purchase_in`, `consumption`, `wastage`, and `adjustment`.
- Inventory subledger value must always equal the 104 ledger balance.

### 5.4 Wastage (الهالك والفاقد)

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

Approved implementation requirements (2026-12-30):

1. Core service `src-core/services/wastage.js` (mirroring `cogs.js`): `createWastageEntry`, `listWastageEntries`, `voidWastageEntry`, `wastageSummary`, exposed in `src-core/index.js` as `create_wastage_entry` / `list_wastage_entries` / `void_wastage_entry` / `wastage_summary` commands. All writes transactional; dates respect the accounting start date and closed cash periods (`assertDateEditable`).
2. Schema: `wastage_entries` (date, category CHECK, journaled `total_cost`, reporting-only `estimated_total`, notes, void fields) and `wastage_entry_lines` (optional inventory FK, item name, unit text, quantity, journaled unit/total cost, estimated unit cost). `inventory_movements.movement_type` gains `'wastage'` with a `wastage_entry_id` column, including a safe rebuild migration for databases created before this module (existing movements preserved).
3. Journal: costed wastage posts Dr 514 / Cr 104 (reference type `wastage`); quantity-only entries post no journal. Voiding reverses the journal (when present), deletes the wastage movements, recomputes inventory from movements, and keeps the voided row as history. Inventory subledger must always equal the 104 ledger balance.
4. Validation (Arabic errors, atomic — no partial writes): invalid category/date, non-positive quantity, missing finished-item name, negative/non-integer estimated cost, and insufficient inventory (including merged duplicate lines for the same item) are rejected.
5. Reports: new `wastage` report (date, Arabic category, item, quantity, unit, journaled amount, estimated amount, notes) with date presets, print, and CSV; journaled and estimated totals shown separately. Account 514 appears automatically in Profit and Loss and the trial balance; the Inventory/Purchases report also exposes a wastage total.
6. Dashboard: today's wastage, total wastage, and current-month wastage computed from the database.
7. UI (Arabic, RTL): a «الهالك والفاقد» page with an entry form (date, category, notes, multi-line editor supporting both line kinds with available-quantity display for inventory items), history table with category filter, totals, and void-with-reason. No English labels are shown to the user.
8. No cash effect: wastage never touches الصندوق (101), liabilities, or sales.

Approved wastage categories/identifiers:

- `dough_loss` — فقدان / تلف عجين
- `bad_quality` — خبز رديء الجودة أو تالف
- `burnt` — احتراق
- `spoiled` — تلف أو انتهاء صلاحية
- `other` — سبب آخر

Wastage acceptance criteria:

- Purchase flour/dough, record dough wastage: Dr 514 / Cr 104 posted once, inventory quantity/value and ledger 104 decrease together, cash unchanged, P&L shows 514 separately from 501.
- Wastage quantity above available stock (including two lines for the same item that only exceed stock combined) is rejected with an Arabic error and writes nothing.
- Bad-quality finished bread recorded without an inventory item: quantity/reason/estimated value are stored and reported, no journal is posted, inventory is unchanged.
- Voiding a costed entry restores inventory and balances; voiding a quantity-only entry succeeds without a journal; double-void is rejected.
- Wastage report and dashboard figures match the recorded entries; `npm test` passes with new wastage tests (journal, stock limits, void restore, report, command dispatch, legacy-DB migration).
- Mixed entry journals only the inventory-linked portion; full-consumption wastage clears the item value exactly; legacy database migration preserves movements.

### 5.5 Expenses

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

Approved additional category (2027-01-01):

- **Salaries / الرواتب والأجور** — `salaries`, mapped to account **502 – الأجور (Wages)**.

Fields:

- Date.
- Category.
- Amount.
- Payment method.
- Description.
- Notes.

Accounting rules:

- Cash expenses decrease cash.
- Credit expenses create liabilities.
- Operating expenses must remain separate from inventory purchases.

Salaries requirements:

- `expenses.category` CHECK includes `salaries`.
- `EXPENSE_CATEGORY_ACCOUNT.salaries = 502` (`CODE.WAGES`) and `EXPENSE_CATEGORY_AR.salaries = 'الرواتب والأجور'`.
- Cash salary expense posts **Dr 502 / Cr 101**; credit salary expense posts **Dr 502 / Cr accrued expense (2011)** and creates the standard accrued-expense liability; void/edit behave as before.
- Safe migration `migrateExpensesCategorySalaries` rebuilds the `expenses` table transactionally preserving rows and the `idx_expenses_date` index.
- 502 appears in operating expenses, P&L, annual expense analysis, and reports with the Arabic category label.
- Acceptance: all 12 categories map to their accounts; cash expenses decrease cash; legacy CHECK migration allows salaries; credit expense leaves cash unchanged, creates accrued liability, and void reverses everything.

### 5.6 Funding and Financial Support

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

Additional approved accounting classification:

- Non-repayable support/other income posts to account **402** (not 401 sales revenue).
- Family loan posts Dr 101 / Cr 202 plus a linked liability.
- Repayable mismatch is rejected; owner capital credits 301.
- Acceptance: family loan of 100 NIS is Dr 101 / Cr 202 plus a liability, never sales revenue; owner capital credits 301; family support credits 402, not 401.

### 5.7 Withdrawals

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

Example: The owner withdraws 50 NIS for personal use — record it as Owner Drawings, not as an operating expense.

Another example: A family member takes 100 NIS from business funds — record it as Family Withdrawals, not as an operating expense.

These transactions must appear in separate reports.

Provide an option to record the amount as a receivable from the individual if it is an advance or a recoverable amount, rather than treating it as a permanent withdrawal.

Accounting mapping/requirements:

- Owner personal withdrawals debit 302; family withdrawals debit 3021; other withdrawals debit 3022.
- Recoverable advances debit 1031 receivable; settlement returns cash and reduces the advance (`settle_withdrawal`).
- Void/edit of an advance is blocked after settlement; non-recoverable void restores cash.
- Separate summaries/reports are provided for owner, family, and other withdrawals.
- Acceptance: owner/family/other withdrawals debit 302/3021/3022 and report separate summary totals; recoverable family advance debits 1031 and settlement returns cash/reduces the advance.

### 5.8 Liabilities and Debts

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

Additional approved requirements:

- Manual liability creation posts a balanced journal with the correct debit/credit accounts.
- Partial payments reduce `remaining_balance` and cash; overpayment is rejected; void restores all.
- `creditorStatement` totals are correct and include credit-purchase linked liabilities.
- Credit purchases create a linked supplier liability automatically, posted once; editing/voiding a credit purchase or its liability is blocked after a payment is recorded.
- Acceptance: manual liability creation, partial payments, overpayment rejection, void restoration, and creditor statement reconciliation all behave as described.

### 5.9 Cash Management

A simple daily cash management system.

Display:

- Opening balance.
- Cash receipts.
- Cash payments.
- Withdrawals.
- Expected accounting balance.
- Actual cash balance.
- Difference between expected and actual balances.

Formula:

`Closing Balance = Opening Balance + Cash Receipts - Cash Payments.`

Provide a daily cash closing screen.

The user enters the actual amount of cash physically available.

The system compares it with the expected accounting balance.

If a difference exists, record it and request a note explaining the difference.

Do not allow daily cash closing without displaying the reconciliation result.

Additional approved cash-closing rules:

- Cash movements are derived from active balanced journal lines on account 101.
- A non-zero difference requires a note (database trigger rejects missing notes); shortage reduces ledger cash to actual; overage increases ledger cash to actual; next-day preview opening matches prior actual.
- Cannot close the same day twice (`SESSION_ALREADY_CLOSED`); cannot create/edit/void/pay transactions on or before a closed session date (`PERIOD_CLOSED`).
- Credit sales/purchases never affect physical cash or unclosed-day detection; owner/family withdrawals are cash outflows in expected balance.

#### 5.9.1 Forgotten Daily Cash Close — Detection, Warning and Late Closing (approved 2026-12-31)

When the owner forgets to close a day's cash (e.g. yesterday), the system must detect it, warn before the day is absorbed into a later combined close, and offer a guided late close — instead of silently merging the skipped day into the next session, after which it can never be closed separately (`PERIOD_CLOSED` locks everything on/before the last closed date).

**No reopen/edit of closed sessions is introduced:** once closed, a session stays closed forever; all protection happens before that point.

Approved decisions:

- Closing a later date over days that have cash movements: **warn + allow combined** — an explicit Arabic confirmation naming the skipped days is required, but the close is never silently blocked (empty/closed-shop days stay closable as today).
- Late close supports **both** actuals: (a) the day's physical cash was actually counted/written down; (b) it was not counted separately and is **derived** from the recorded transactions (book balance), or derived backwards from a later day's physical count minus the intervening recorded movements. A derived balance is always marked as an estimate, never presented as physically counted cash.
- **No reopen** of the last session as a repair path; prevention replaces repair.
- **Current authorization refinement (approved 2027-01-02):** combined close is owner-only. The client-sent `allow_skipped_days` boolean is ignored in the core; the dispatcher passes the authenticated actor, and only `role === 'owner'` may close over skipped days. Accountant/direct non-owner callers are rejected atomically with Arabic `COMBINED_CLOSE_OWNER_ONLY` naming the skipped dates. Normal (non-combined) cash closing remains available to owner and accountant. The UI keeps the confirmation checkbox/warning for owner UX but blocks non-owner combined closes in the UI.

Requirements:

1. Core detection in `src-core/services/cash.js` (logic in the core layer, independent of the UI): `getUnclosedCashDays` / extended `getCashStatus` return `earliest_unclosed_date`, `unclosed_count`, and `unclosed_days` (`{ date, expected_closing_balance, net_movement, movements_count }`). An *unclosed day* = a date after the last closed session (or the accounting start if none) and on/before the status date that has at least one `cash_movements` row with `reference_type != 'cash_session'`. Calendar days with no cash movements — and credit-only days (no account-101 movement) — are never flagged and never block closing.
2. `getCashPreview` additionally returns `skipped_unclosed_days` (unclosed days strictly before the requested session date), so the UI can warn before saving.
3. Guard in `closeCashSession` (transactional): if `skipped_unclosed_days` is non-empty, reject atomically unless the authenticated user is the owner; the current rejection code is `COMBINED_CLOSE_OWNER_ONLY` (the prior `allow_skipped_days` flag mechanism is superseded by the approved owner-only refinement).
4. Closing methods: `actual` (default; the day's physical cash was counted — existing difference-note and shortage/overage journal rules unchanged), `derived` (no counted cash: without a later count the closing balance is the expected/book balance; with `today_actual_balance` + `count_date` it is derived backwards from that later count minus intervening movements, rejecting negative derivations atomically; an explanatory note is always required), and `combined` (a counted close that absorbs skipped days after explicit confirmation). Next-day opening always equals the previous closing (counted for actual/combined, derived estimate for derived), so balances continue chronologically; any real shortage hidden inside a derived day surfaces on the next counted day.
5. Schema: `cash_sessions` gains `actual_counted_balance` (nullable — `NULL` for derived closes, so a calculated balance is never counted cash), `derived_balance`, `closing_method` (`actual`/`derived`/`combined`), `closing_status` (`closed`/`derived_unverified`), `actual_source` (`counted`/`derived`), and `is_late`, via a safe rebuild migration in `src-core/db/connection.js` that preserves all rows and backfills them as counted actual closes (and relaxes the old `actual_closing_balance >= 0` CHECK). The `session_date UNIQUE` constraint already prevents duplicate closes; `PERIOD_CLOSED` behavior is unchanged.
6. Dashboard (`getDashboard` exposes `unclosed_cash_days`/`unclosed_cash_count`/`earliest_unclosed_cash_date`): persistent Arabic banner when unclosed days exist, with a button opening the Cash page. A derived last close is reported as an unverified estimate (`last_derived_balance`), never as actual cash.
7. UI (Arabic, RTL, strings in `src/i18n/ar.js`): `App.vue` shows a non-blocking startup notice when an earlier day is unclosed; `CashView.vue` opens on the earliest unclosed date, shows the missed-days banner with a jump button, offers the actual/derived method choice in the close form, requires the owner-only combined-close confirmation (with the skipped dates listed), repeats the warning and method in the confirmation modal, and after a successful late close automatically advances to the next unclosed day. Sessions table, session details, and the Cash Reconciliation report show Arabic method/status labels («إغلاق فعلي» / «إغلاق تقديري» / «إغلاق مجمّع», «تقديري غير موثّق بالعدّ», «إقفال متأخر»).
8. Existing combined closes opt in explicitly in trusted in-process callers with owner role; tests seed Jan-31 close and demo seed month-end closes with explicit owner role. No caller can skip silently.

Cash acceptance criteria:

- Normal daily closing and zero-transaction closing succeed; next-day opening equals the previous closing.
- Closing today with yesterday unclosed (and skipping several days) is rejected atomically without owner authority; status, preview, and dashboard list every missed date; owner combined close succeeds after confirmation, after which skipped days are locked.
- Forgotten day closed late with a known counted actual posts its difference journal once and keeps later days closable in order.
- Derived closes store no counted cash (`actual_counted_balance` is `NULL`, status `derived_unverified`), require a note, derive the next opening chronologically, and surface any hidden shortage on the next counted day; count-derived splits and negative derivations are tested.
- Double close is rejected with `SESSION_ALREADY_CLOSED`; credit sales/purchases never affect physical cash or unclosed-day detection; owner/family withdrawals are cash outflows.
- Legacy `cash_sessions` migration preserves rows as counted closes; `npm test` passes with the new suite in `tests/cash-closing-missed-days.test.mjs`.
- Accountant with `allow_skipped_days: true` is rejected atomically; owner combined close succeeds regardless of client boolean (`tests/cash-combined-owner.test.mjs`).

### 5.10 Fiscal Year-End Closing

The owner can explicitly close a fiscal year, carry balance-sheet continuity forward correctly, prevent edits to closed fiscal years, and preserve all existing accounting data and rules.

Approved direction:

- Grounded in the existing codebase: integrated with `accounting/journal.js`, services/helpers/cash/reports/dashboard, DB schema/connection/accounts, command dispatch/permissions/audit, and tests.
- **Fiscal year:** default calendar year (Jan 1–Dec 31). Owner performs closing manually. Dashboard and startup warn when a prior fiscal year becomes eligible for closing. Respects existing `accounting_start_date` (a first partial year starts on that date).
- **Owner-only action:** only role `المالك` may perform year-end closing; accountant/read-only may view fiscal years, closing preview, opening balances, and historical reports according to existing permissions. Enforcement is in the core, not UI only.
- **Arabic RTL UI only:** all user-facing labels/messages/dialogs are Arabic (`إقفال السنة المالية`, `السنوات المالية`, `السنة المالية مغلقة`, `قيد إقفال السنة`, `الأرصدة الافتتاحية`, `صافي الربح`, `صافي الخسارة`, `أرباح سنوات سابقة`). A review screen is required before final confirmation.
- **No silent accounting-rule changes:** no data deletion/replacement, no demo data, no cash/inventory quantity side effects, and the existing COGS reporting limitation remains explicitly documented.

Accounting design:

1. **Closing journal entry (annual):** one balanced closing entry per fiscal year, posted atomically, with unique reference type `year_end_close` and `reference_id = year`. Duplicate closing is prevented by the fiscal-year status, the active journal uniqueness constraint, and service checks.
2. **Accounts closed:** all revenue accounts (401 sales revenue and 402 non-repayable support/other income) and expense accounts (501–514) are closed into equity account **303 – أرباح سنوات سابقة (Retained Earnings)**. Net profit credits 303; net loss debits 303. Zero-activity years close without a synthetic journal.
3. **Accounts carried forward:** balance-sheet accounts (101–106, 201–204, 301–303, including owner-drawings equity accounts) remain open/cumulative. Owner drawings remain separate from operating expenses.
4. **No synthetic opening journal duplication:** no opening journal entries are posted. New-year opening balances are derived from cumulative balances through prior year end and exposed through `get_fiscal_year_opening_balances` and the `السنوات المالية` page.
5. **Integrity constraints:** closing journal balances (debits = credits), inventory subledger equality with account 104 is preserved, and closing does not modify cash sessions/movements or inventory quantities.

Fiscal-year lock:

- Separate **fiscal-year lock** in `fiscal_years` (independent from daily cash `PERIOD_CLOSED`).
- `assertDateEditable` checks fiscal-year closure first and then daily cash restrictions. After closing 2026, normal writes dated <= 2026-12-31 are rejected with Arabic `FISCAL_YEAR_CLOSED`, while >= 2027-01-01 is allowed.
- Narrow technical exception: only the annual `year_end_close` posting bypasses the daily-cash/fiscal lock path; it still enforces fiscal-year eligibility, chronological prior-year closure, unclosed-cash-day checks, and all other journal validations. `closeCashSession` also rejects new closes inside a closed fiscal year.

Daily cash interaction:

- Before annual closing, unclosed cash-movement days are detected with existing `getUnclosedCashDays` logic up to the fiscal year end.
- The review screen lists those dates and blocks closing with Arabic `UNCLOSED_CASH_DAYS` until the owner resolves them through the existing daily cash workflow (actual/derived/combined). No unclosed day is silently absorbed and no daily cash session is auto-created.

Database and migration:

- Added `fiscal_years` table in `src-core/db/schema.sql` with `id`, unique `year`, `year_start`, `year_end`, `status` (`open`/`closed`), `closed_at`, `closed_by_user_id`, `closing_journal_entry_id`, `notes`, `created_at`, `updated_at`; constraints enforce valid dates/status/closed-row consistency; indexes cover status/end and unique closing journal references.
- Added account **303 – أرباح سنوات سابقة** to `src-core/db/accounts.js` seeding (`INSERT OR IGNORE`), so existing databases receive it safely.
- Schema creation is additive and idempotent; existing accounting records are preserved (verified by migration test).

Reporting and UI:

- Profit & Loss is period-bounded and supports the selected fiscal year (`options.fiscal_year` or the report fiscal-year selector). It excludes `year_end_close` entries so a closed year still shows its original revenue/expenses instead of zero.
- Financial Position remains cumulative to the as-of date and includes retained-earnings account 303 and the equation check.
- Trial Balance / Accounts supports fiscal-year or as-of-date selection.
- Dashboard shows current and displayed fiscal-year status and warns when a prior fiscal year is eligible for closing, with a link to the new page.
- Dedicated Arabic `السنوات المالية` page includes the year list, review modal, blockers, proposed closing journal, effect summary, final confirmation checkbox, and derived opening-balances view.
- Historical closed years remain available for reporting. Reports page includes a fiscal-year selector in addition to custom date ranges.

Permissions, audit, and commands:

- Core commands: `list_fiscal_years`, `get_fiscal_year_close_preview`, `close_fiscal_year`, `get_fiscal_year_opening_balances`; `get_report` / `get_accounts` / `get_trial_balance` accept fiscal-year selection.
- `close_fiscal_year` is owner-only in the core permission catalog; all roles can view fiscal-year metadata, preview, and opening balances.
- Successful closing is logged in `process_log` and written to `auth_audit_log` as `fiscal_year_closed` (safe metadata: year, journal id presence, who/when stored in `fiscal_years`).

Acceptance criteria:

- Successful closing creates one balanced closing journal and marks the year closed; duplicate closing is rejected (`FISCAL_YEAR_ALREADY_CLOSED`).
- Profit (`401`+`402` and expenses -> credit 303), loss (debit 303), and zero-activity no-journal cases are tested.
- Historical transactions/edits/voids/cash closes are blocked after close; new-year transactions are allowed; prior open years must be closed chronologically.
- Inventory subledger remains equal to account 104; no cash/inventory movement side effects.
- Unclosed cash-day detection blocks closing and reports dates; year-end closing journal still posts on 12-31 when that daily cash session is closed.
- Owner-only permissions, security audit, process log, and all-role viewing are tested.
- Fiscal-year P&L, Financial Position, opening balances, dashboard status/warning, partial first year, and safe legacy migration are tested.
- `tests/fiscal-years.test.mjs` covers 10 scenarios; `npm test` and `npm run build:web` pass.

Approved design decisions:

1. Close **all revenue accounts (401 and 402)** and expenses 501–514 into 303.
2. Account 303 Arabic name: `أرباح سنوات سابقة` (English: Retained Earnings).
3. A partial first period after `accounting_start_date` is closable as the first fiscal year (year_start = accounting_start_date).
4. Closing journal date is the fiscal `year_end`; the closing entry has only the narrow daily-cash-lock exception described above.
5. Zero revenue/expense movement closes the year with no journal entry and a clear Arabic confirmation message.
6. UI placement: dedicated `السنوات المالية` page in the sidebar.
7. Reports include a fiscal-year selector in addition to custom date ranges.
8. Post-close corrections are allowed only as new entries in an open future period; editing/voiding closed-year records is blocked.

### 5.11 Fixed Assets and Owner Capital — «الأصول ورأس المال» (approved 2027-01-01)

Give the owner a way to record (a) new fixed assets such as ovens, refrigerators, and mixers, and (b) owner capital contributions, without distorting inventory or profit. Before this feature there was **no way to record an asset**: account **105 – المعدات** existed in the chart of accounts, Financial Position, trial balance, and annual cash-flow investing classification, but no service or screen ever posted to it. Cash capital did exist (`funding_type = owner_capital`, Dr 101 / Cr 301) but was buried inside «التمويل والدعم» mixed with loans and support.

Approved direction:

- **One new Arabic RTL page «الأصول ورأس المال»** with two tabs, reusing existing components, engines, and accounts (105, 101, 201, 301). No new accounts are added.
- **Tab 1 — الأصول الثابتة:** an asset register with Arabic form (date, asset name, supplier/contributor, cost, notes) and three acquisition types:
  - `cash_purchase` شراء نقداً من الصندوق → **Dr 105 / Cr 101**
  - `credit_purchase` شراء بالآجل → **Dr 105 / Cr 201** + one linked supplier liability (reusing `liability-link.js`)
  - `owner_contribution` مساهمة عينية من المالك → **Dr 105 / Cr 301** (equipment the owner already owns; no cash movement, never profit or sales)
- **Tab 2 — رأس المال:** a dedicated cash-contribution form delegating to the existing funding engine unchanged (`create_funding` with `owner_capital`, repayable 0 → Dr 101 / Cr 301), with its own register. Opening capital is recorded the same way, dated the accounting start date. Cards show cash contributions, in-kind contributions (from the asset register summary), and the 301 ledger balance as the authoritative total.
- **No depreciation, no asset disposal, and no full opening balance sheet in this version** (approved scope): assets stay at purchase cost in Financial Position (105) until a separately approved depreciation/disposal task. Pre-existing equipment can be recorded with date = accounting start date.

Database and core service:

- New additive table `fixed_assets` in `src-core/db/schema.sql` (`CREATE TABLE IF NOT EXISTS` + date index; legacy databases upgrade safely on open, verified by migration test): `asset_date`, `asset_name`, `supplier`, `cost` (integer agorots > 0), `acquisition_type` CHECK (`cash_purchase`/`credit_purchase`/`owner_contribution`), `notes`, void fields, timestamps.
- New service `src-core/services/assets.js` mirroring purchases/funding: `createAsset`, `listAssets`, `updateAsset`, `voidAsset`, `assetsSummary` (count/total/cash/credit/contribution). All writes transactional; Arabic validation (`INVALID_ASSET_NAME`, `INVALID_ACQUISITION_TYPE`, amount/date errors); `assertDateEditable` enforces closed daily-cash period and fiscal-year lock. Editing voids the old journal/linked liability and reposts inside one transaction (exactly one active journal remains). Register total always ties to 105 ledger balance.
- Commands in `src-core/index.js` (`COMMAND_MAP` + API methods): `list_assets`, `create_asset`, `update_asset`, `void_asset`, `assets_summary`, with reference type `asset`.
- Permissions in `src-core/auth/permissions.js`: owner and accountant create/edit/void; **read-only can view the asset register only** (`list_assets`/`assets_summary` in the read-only set). The capital tab is hidden for read-only users because funding records require the accountant/owner role (unchanged `list_funding` permission); anonymous dispatch is rejected as before.

Reporting integration:

- Account 105 flows into Financial Position and trial balance; annual cash-flow statement classifies a 101 counterpart of 105 as investing outflows (`investing_assets`). In-kind contributions have no 101 line and stay out of cash flow; credit purchases are non-cash and excluded. Statement of changes in equity picks up 301 movements from both cash and in-kind contributions.

UI:

- `src/views/AssetsCapitalView.vue`: tabs «الأصول الثابتة» / «رأس المال», stat cards, entry forms with per-type Arabic accounting hints, register tables with totals and date filters (assets), edit-in-form, void-with-reason via `ReasonModal`, and a read-only notice (form hidden, actions removed) for read-only users. All strings in `src/i18n/ar.js` (`assetsCapital` section, `acquisitionTypes`/`acquisitionHints`, `referenceTypes.asset`, new nav entry **«الأصول ورأس المال»** placed after «الالتزامات والديون» so existing hard-coded nav indices are unchanged), new `assets` icon in `src/components/Icon.vue`, wiring in `src/App.vue` (`VIEW_COMPONENTS` + owner/accountant/read-only module lists) and `src/components/Sidebar.vue`, plus `liabilitySources.asset` label.

Acceptance criteria:

- Safe legacy migration; cash purchase Dr 105/Cr 101 with inventory (104), inventory items, and COGS untouched and register tied to 105.
- Credit purchase Dr 105/Cr 201 with exactly one linked supplier liability that pays down normally and cash unchanged.
- In-kind contribution Dr 105/Cr 301 with no cash/liability effect (301 = cash + in-kind).
- Edit credit→cash and back keeps one active journal, voids old liability, and creates new one once; void restores all balances (double-void rejected `NOT_FOUND`).
- Invalid name/amount/type/date rejected with Arabic errors and nothing written; closed cash period rejected `PERIOD_CLOSED`.
- Annual cash flow classifies cash purchase as investing, excludes in-kind/credit, and reconciles (`ledger_difference = 0`); cash capital through funding still posts Dr 101/Cr 301 including opening contribution dated start date.
- Permission matrix: read-only views register, denied writes and funding access, accountant writes, owner voids, anonymous `AUTH_REQUIRED`; command dispatch works.
- `tests/assets-capital.test.mjs` passes 12/12; full suite and `npm run build:web` succeed.

### 5.12 Pricing Analysis — «تحليل التسعير» (approved 2027-01-01)

A simple, standalone **Pricing Analysis** feature («تحليل التسعير») in the offline Arabic RTL application. The user enters a product name, a proposed selling price (NIS), and ingredient/raw-material costs (NIS); the system calculates the material cost percentage and color-codes it, and can save, edit, and delete multiple analysis scenarios.

This feature is **ANALYSIS ONLY**. It must never create, modify, or delete any accounting data, and it must not be linked to real system costs or COGS in this first version.

Strict constraints:

1. Never create, modify, or delete journal entries, inventory movements, cash, sales, purchases, expenses, wastage, liabilities, or any other accounting record.
2. Do not modify any existing table, service, report, command, or permission in a way that affects current functionality. All changes to existing files are strictly additive.
3. No automatic journal entries and no inventory effects.
4. No link to COGS (501), Inventory (104), sales, purchases, or any real cost from the system in this version.
5. All calculations live in the frontend or in a completely isolated new core service.
6. Create a new table only if needed, using safe migration (`CREATE TABLE IF NOT EXISTS`).
7. Fully offline, Arabic UI, full RTL, consistent with existing architecture and UI patterns.
8. The service only reads/writes `pricing_analyses`; it never imports accounting/journal/inventory/cash modules.
9. No journal postings, no account codes (501/104), no inventory movements, no cash sessions, no `process_log` business events.
10. No foreign keys or references to accounting tables; deleting a row touches only `pricing_analyses`.
11. Saving/deleting triggers no automatic effects anywhere else in the system.
12. The frontend can only mutate through the new commands and never calls existing write commands.
13. Full-database backups include the new table automatically; restoring an older backup recreates it empty at next startup via `schema.sql` (no backup code change).

Database (final implemented schema):

```sql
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
```

- Monetary amounts are stored as integer agorots (1 NIS = 100 agorots), matching every other table. Material cost input accepts up to 5 decimals and is stored exactly in integer units of 1/100000 NIS (`material_cost_units`); legacy agorot rows convert ×1000 by safe additive migration. Selling price stays at 2 decimals.
- The percentage and color level are **not stored**; they are always derived from the amounts so they can never become stale.
- Selling price must be > 0 (prevents division by zero); material cost may be 0 and may exceed the selling price.
- Deletion is a real delete of an analysis-only row; no accounting table references `pricing_analyses`.
- `created_by_user_id` is optional metadata only; no effect on users or accounting.
- Additive columns `batch_yield` (default 1), `packaging_cost_units` (default 0), `material_cost_units`, `ingredients_json` (`[]`), and `target_percentage_bp` (default 3000) use safe additive migrations in `src-core/db/connection.js`; existing rows keep working with no data loss. (This supersedes the initial “no `ALTER TABLE`, no change to `connection.js`” planning constraint recorded before the recipe-costing upgrade.)

Calculation and validation rules:

- Formula: `percentage = (materialCost ÷ sellingPrice) × 100` (displayed to 2 decimals, Arabic formatting).
- Primary percentage/color uses **per-piece material cost ÷ selling price** when batch yield is set.
- Classification uses exact integer arithmetic (no floating-point boundary errors):
  - **Green:** less than 28% (`material × 100 < 28 × price`)
  - **Yellow:** 28% – 35% inclusive (`28 × price ≤ material × 100 ≤ 35 × price`)
  - **Red:** above 35% (`material × 100 > 35 × price`)
- Arabic validation in the core layer: product name required after trimming (max ~120 chars); selling price required, > 0, max 2 decimals; material cost required, ≥ 0, max 2 decimals (with recipe-costing ingredients up to 5 decimal unit prices and quantities up to 3 decimals).
- A dedicated non-negative amount parser lives inside the new pricing service (`nisToAgorots` in `helpers.js` rejects 0 and must not be modified).
- `create`, `update`, and `list` return the computed percentage and color level for each row.
- Ingredient breakdown: form accepts multiple ingredient rows — name, quantity (up to 3 decimals), used unit (`غرام` / `كغ` / `مل` / `لتر` / `قطعة` / `وحدة`), unit price (up to 5 decimals), and price unit. Line cost is computed automatically in core and frontend preview with same-family conversion (mass, volume, count); mismatched families or unknown units are rejected. Example: `200 غرام × 5₪/كغ = 1₪`. Costs sum automatically into «تكلفة المواد الخام التقديرية (شيكل)» and drive percentage/color; stored in `pricing_analyses.ingredients_json` and shown in saved table.
- Batch yield: «عدد القطع في الدفعة (حبة)» divides batch material total per piece; percentage/color uses per-piece material cost ÷ selling price with exact 28%/35% boundaries.
- Packaging cost per piece: «تكلفة التغليف للقطعة (شيكل)» is added to total cost per piece and profit metrics while remaining separate from material-cost percentage.
- Profit and pricing summary: live cards show batch material total, material per piece, packaging per piece, total cost per piece, profit per piece, profit margin %, total batch profit, total cost %, and suggested selling price for the configured target material percentage (default 30%, rounded up to the nearest agora).
- Editing saved analyses: saved scenarios keep full editability (product, selling price, yield, packaging, target %, ingredient rows) via `update_pricing_analysis`; legacy ingredient rows convert into the structured format when edited.
- Validation errors with Arabic messages: `INVALID_BATCH_YIELD`, `INVALID_PACKAGING_COST`, `INVALID_TARGET_PERCENTAGE`, `INVALID_INGREDIENT`; writes are atomic and invalid updates leave the saved row unchanged.

Commands and permissions:

- New isolated service `src-core/services/pricing.js` exposing save, list, update, delete (no imports from journal/inventory/cash/reports).
- Register in `src-core/index.js` (API methods and `COMMAND_MAP`):
  - `list_pricing_analyses`
  - `create_pricing_analysis`
  - `update_pricing_analysis`
  - `delete_pricing_analysis`
- Add the commands to `src-core/auth/permissions.js` without changing any existing command's access.
- Permission access: **owner** and **accountant** can view, save, update, and delete; **read-only** can view only and receives `PERMISSION_DENIED` on save/update/delete. Sidebar item visible to all authenticated roles, consistent with «التقارير».
- No business `process_log` events are added; only the dispatcher's existing generic failure/success logging applies, and no raw payloads are logged.

UI structure (Arabic RTL):

- New sidebar item **«تحليل التسعير»** after «التقارير» (with its own icon).
- Page title «تحليل التسعير» with a short note that it is an indicative analysis only and is not linked to accounting figures.
- Entry form: «اسم المنتج», «سعر البيع المقترح (شيكل)», ingredient rows, batch yield, packaging, target %.
- Live result panel: percentage, colored badge (أخضر / أصفر / أحمر) with Arabic label, and a legend of the three ranges.
- Actions: «حفظ التحليل» (disabled until inputs are valid), «تفريغ الحقول», and edit actions «حفظ التعديلات» / «إلغاء التعديل» when editing.
- Saved scenarios table (newest first): product name, selling price, material cost, cost percentage with colored chip, saved date, edit/delete actions, delete confirmation modal.
- Empty state when no analyses are saved; toast feedback; all strings in `src/i18n/ar.js`; reuse existing components and styling conventions.
- New CSS classes are prefixed (`pricing-`) and appended to `src/style.css`; no existing styles changed.

Acceptance criteria:

- Opening a database (new or pre-existing without the table) creates `pricing_analyses` via `schema.sql` without altering any existing table or data.
- Saving an analysis stores trimmed product name and agorot/units amounts; listing returns computed percentage and color level; delete removes only the selected row; edit updates the selected row.
- Validation rejects empty name, missing/zero/negative price, negative cost, and invalid decimals/units with Arabic errors and writes nothing.
- Color thresholds: < 28% green, 28%–35% yellow (both boundaries inclusive), > 35% red; display rounded to 2 decimals without misclassifying boundary cases.
- Saving/editing/deleting analyses leaves all accounting tables (journal entries/lines, inventory movements, cash sessions/movements, sales, purchases, expenses, wastage, liabilities) unchanged; trial balance, P&L, and reports are identical before and after.
- Permission matrix: owner and accountant can view/save/update/delete; read-only can view but receives `PERMISSION_DENIED` on writes; existing commands keep their current permissions.
- Recipe costing: `200 غرام × 5₪/كغ = 1₪`, volume/piece conversions work, mismatched families rejected; batch yield calculates per-piece cost and exact 28%/35% boundaries; packaging/profit/batch profit/suggested selling price match core and frontend preview; new columns migrate safely; saved rows remain readable/editable; invalid inputs return Arabic errors and leave data unchanged.
- UI is fully Arabic RTL with colored results and confirmation on delete; `npm test` and `npm run build:web` pass.

### 5.13 Process and Error Log for Failed Operations (approved 2026-12-31)

Goal: give the owner and developer a persistent, local record of failed processes and system errors — instead of only transient on-screen toasts and the single "last automatic backup status" in settings. The system remains fully offline and local, with an Arabic RTL interface.

Approved decisions:

- Storage is a local SQLite table (`process_log`) inside the same database file — no external service, no cloud logging, no network calls, no new npm dependencies.
- Central interception in `executeCommand` (the single command dispatcher used by the UI, the Tauri sidecar, the dev bridge, and `auto-backup.mjs`) logs every failed command with `level = 'error'`, `command`, `status` (the error code, e.g. `INVALID_AMOUNT`, `PERIOD_CLOSED`, `INTERNAL_ERROR`), and the Arabic `message_ar`.
- Important operational successes are also recorded at `level = 'info'`: `create_backup`, `restore_backup`, `run_scheduled_backup`, `set_auto_backup_enabled`, `clear_process_log`. Business transactions (sales, purchases, …) are not logged on success to keep the log focused on failures and operational events.
- **Privacy / safety:** raw command payloads are never logged; only a small sanitized metadata object (error code + message) is stored. Logging is strictly best-effort — a logging failure must never throw, fail a command, or break an accounting transaction.
- Existing automatic-backup status fields in settings remain unchanged (still written by `recordAutoBackupResult`); automatic-backup failures also appear in `process_log` through `executeCommand`.
- Manual clearing only (`clear_process_log`) with explicit UI confirmation; clearing never touches accounting data and only deletes `process_log` rows.

Requirements:

1. Schema: `process_log` (`id`, `occurred_at` default UTC timestamp, `level` CHECK `info`/`warning`/`error`, `source`, `command`, `reference_type`, `reference_id`, `status`, `message_ar`, `details_json`) plus indexes on `occurred_at` and `(level, occurred_at)` in `src-core/db/schema.sql` (created via `CREATE TABLE IF NOT EXISTS`, so existing databases migrate safely on open).
2. Service: `src-core/services/log.js` exports `logEvent(db, event)`, `listProcessLog(db, { level, status, from, to, limit })` (newest first, limit default 200 capped at 1000), and `clearProcessLog(db)` (transactional delete returning `{ deleted }`). All UI strings live in `src/i18n/ar.js` (Arabic only).
3. Wiring: `src-core/index.js` logs failures from `executeCommand` (including `UNKNOWN_COMMAND`), logs the audited success events, and exposes `list_process_log`, `get_process_log`, and `clear_process_log` commands (and matching createSystem methods `listProcessLog` / `clearProcessLog` / `logEvent`).
4. UI (Arabic, RTL): a «سجل العمليات والأخطاء» card in `SettingsView.vue` with level filter («الأخطاء فقط» / «الكل»), refresh button, Arabic time formatting, level badges (خطأ/تحذير/معلومة), command/status/message columns, and a confirmed «مسح السجل» button.
5. Not a financial report: the log is not part of `REPORT_LIST` and never changes balances, journal entries, or accounting figures.

Acceptance criteria:

- A failing command (e.g. unknown command `UNKNOWN_COMMAND` or invalid sale amount) returns `ok: false` as before and writes an `error` row with matching status and non-empty `message_ar`.
- Successful business operations do not flood the log; audited operations (backup create/restore/schedule) write `info` rows.
- Filtering by level = `'error'` returns only errors; results are ordered newest first; `details_json` never contains the raw payload dump.
- `clear_process_log` empties prior rows without affecting accounting tables; `npm test` passes with `tests/process-log.test.mjs`.

### 5.14 Reports

Generate the following periodic reports automatically:

1. Daily Sales Report.
2. Monthly Sales Report.
3. Sales Breakdown Report (`sales_breakdown` — تفصيل المبيعات): approved 2027-01-02 — groups non-voided sales by optional `sales.product_name`, showing per-product sale count, cash, credit, and total amount, sorted by total amount descending, with date filter, print, and CSV. Sales with an empty/whitespace product name are grouped under one Arabic **«غير محدد»** line. Grouping is by the optional product name only; no product master, item table, or category data is required.
4. Purchases Report.
5. Supplier Purchases Summary (`supplier_purchases` — ملخص مشتريات الموردين): aggregated purchases by supplier with cash/credit split.
6. Expenses Report.
7. Owner Withdrawals Report.
8. Family Withdrawals Report.
9. Funding and Support Report.
10. Liabilities and Debts Report.
11. Creditor Statement (`creditor_statement` — كشف حساب دائن): first-class report with date filters, per-creditor summary/detailed running balance, print, and CSV.
12. Cash Flow Report (detailed cash-movement report, distinct from the annual classified cash-flow statement).
13. Cash Reconciliation Report.
14. Profit and Loss Statement (`profit_and_loss`) — gross profit is sales revenue **401 − COGS 501 only**; operating expenses 502–514 (excluding 501) are shown separately; account **402** (non-repayable support & other income) is shown separately below gross profit and added after operating result; net profit includes 402. This matches the annual `annual_profit_and_loss` rule for the same period, and both exclude `year_end_close` entries.
15. Financial Position Report.
16. Inventory and Purchases Report.
17. Wastage Report (الهالك والفاقد) — by date, category, and item, with journaled cost and estimated (non-journaled) value shown separately.

The current `REPORT_LIST` in `src-core/services/reports.js` exposes these 17 periodic reports.

Date filters:

- Today.
- This week.
- This month.
- This year.
- Custom date range.
- Fiscal-year selection (added with fiscal-year closing/reporting; reports accept `options.fiscal_year` or a report fiscal-year selector in addition to custom date ranges).

Reports must be printable and exportable to CSV.

CSV requirements:

- `reportToCsv` and frontend `csvEscape`/`buildReportCsv`/`buildAnnualReportCsv` apply a spreadsheet formula-injection guard: string cells starting with `=`, `+`, `-`, `@`, tab, or CR are prefixed with `'`; numeric values (including negative numbers) are unchanged.
- CSV uses UTF-8 with BOM, Arabic headers, exact decimal NIS, warnings, and ratio unavailable reasons.

#### 5.14.1 Deferred report enhancements — now implemented/current requirements

The four items originally deferred are now part of current requirements and are recorded in `CHANGELOG.md`:

1. **COGS-aware Profit & Loss:** manual COGS consumption flow exists (`create_cogs_entry` / `void_cogs_entry`, `cogs_entries` / `cogs_entry_lines`); Cost of Goods Sold (501) is included in `profit_and_loss` and `financial_position` so profit reflects remaining inventory. `profit_and_loss` includes 501 and a COGS note; `financial_position` includes `cogs` and equation check. **Approved and implemented 2027-01-02:** periodic and annual P&L use gross profit = 401 − 501, show 402 separately below gross profit, and produce the same net profit for the same period (`tests/reports-enhancements.test.mjs`).
2. **Sales Breakdown Report:** expose `sales_breakdown` with CSV and print support. **Approved 2027-01-02:** group by optional `product_name`, sorted by total amount descending, with sale count and cash/credit/total amounts; unnamed sales appear on one Arabic «غير محدد» line. Implementation of grouping is tracked in `TASKS.md`.
3. **Creditor Statement as a First-Class Report:** expose `creditor_statement` in Reports with date filters, print, and CSV export; implemented and tested.
4. **Supplier Purchases Summary:** aggregated purchases-by-supplier report alongside `inventory_purchases`; implemented as `supplier_purchases` and tested.

#### 5.14.2 Annual Financial Reporting Package (approved 2027-01-01)

A complete annual financial reporting package selected by fiscal year: a landing summary page plus 19 detailed reports covering financial statements, business performance, financial control, and annual financial ratios — while preserving all existing accounting records, closing behavior, fiscal-year locks, and the existing 17-report periodic list.

Status/conditions recorded in the approved task:

- Implemented in all six phases (foundation, statements, financial control, ratios/checklist/anomaly, performance analyses, UI/export/print/docs).
- Preserve existing accounting records, closing behavior, fiscal-year locks, and the existing 105-test baseline.
- Do **not** add new fiscal-year closing blockers without explicit approval. Checklist reconciliation/inventory/COGS issues remain warnings only.
- Do **not** add customer management, production/recipe, stocktake, or bank modules as part of this reporting task.
- No new database migrations unless genuinely required (current plan requires none).
- Keep COGS limitations visible in all affected reports; never imply ledger reconciliation proves physical inventory accuracy.
- All user-facing reports, labels, formulas, explanations, and warnings must be Arabic RTL; calculations live in core services, never in Vue.

Package landing page:

**`annual_summary` — ملخص السنة المالية** (landing page, not counted among the 19 detailed reports)

Shows: selected fiscal year, exact period, status, partial-year indicator, currency NIS; key figures from the core reports; fiscal-year closing status and checklist summary; COGS and data-quality warnings; a compact **المؤشرات المالية السنوية** section using the same core ratio results as report 19; links/cards to the reports below; print, CSV and package-print actions.

Detailed reports — 19 reports:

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

Required accounting corrections:

**Profit and Loss**

- Sales revenue = 401 credits − 401 debits, excluding `year_end_close`.
- COGS = 501 debits − 501 credits, excluding `year_end_close`.
- **Gross profit = 401 − 501 only.**
- Account 402 is shown separately as **other income below gross profit** (removes the practice of including 402 in gross profit).
- Operating result = gross profit − operating expenses (502–514 excluding 501).
- Net result = operating result + 402.
- 402 remains revenue for closing and net result, but is never presented as sales revenue or gross margin; sales revenue and non-repayable support/other income stay distinct.

**Inventory valuation**

- Arabic title: **تقييم المخزون الدفتري في نهاية السنة**.
- Historical quantity and value are reconstructed from dated inventory movements (movement-based valuation), not from current `inventory_items`.
- Explicitly states: it is **historical book value**, not a physical count; reconciliation to account 104 proves only book-to-book consistency; it does not prove physical existence, condition, completeness of recorded movements, or net realizable value; before accounting start inventory is assumed zero and no stocktake adjustment exists.
- No physical-verification column is fabricated; physical verification status shows «غير متوفر — لا يوجد جرد فعلي مسجل».
- The same distinction applies to inventory turnover.

**Accounts Receivable**

The AR report has three clearly separated sections plus a reconciliation memo:

1. **Ledger control balances** — opening, debits, credits, closing for 103 and 1031 using cumulative activity through year-end.
2. **Credit sales records** — active credit sales up to year-end: date, amount, optional product name; explicitly labelled as sales records only, not confirmed outstanding customer balances; customer shown as «غير محدد»; no aging buckets and no per-customer outstanding claims.
3. **Recoverable advances** — recoverable withdrawals, beneficiary, original amount, dated settlements up to year-end (from `withdrawal_settlements`, not current `settled_amount`), and outstanding amount as of year-end.
4. **Reconciliation memo** — compares ledger 103/1031 with composed records and explains differences; a zero difference still does not prove a specific credit sale is unpaid or collectible.

Required Arabic disclosure:

> **لا يوجد ربط بين المبيعات الآجلة والعملاء أو التحصيلات.** لا يتتبع النظام العملاء ولا يسجل تحصيل المبيعات الآجلة أو تخصيص الدفعات عليها؛ لذلك لا يمكن إثبات أن رصيد أي بيع آجل ما زال قائماً، ولا تحديد أعمار الذمم حسب العميل. الأرقام المعروضة هي أرصدة ضبط دفترية وسجلات مبيعات آجلة وسلف قابلة للاسترداد، وليست كشف ذمم مؤكداً.

**Corrected annual cash flow classification**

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

#### 5.14.3 Annual Financial Ratios — «المؤشرات المالية السنوية»

Presentation rules: every indicator returns Arabic name, formula, required source accounts/records, result or **غير متاح** with reason, short Arabic explanation, and data-quality warning. No calculation with zero/negative denominator where inappropriate or missing data. Open-year/partial-year results are marked **أولي / فترة جزئية** and not annualized. COGS limitations appear on every affected ratio. Ratios are calculated in the core service; Vue only renders them. No current/non-current classification, operating-day calendar, customer module, stocktake module, production module, or bank module is added.

Exact formulas and availability:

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

Ratio availability summary:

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

Annual package migrations and scope guardrails:

- No new database migrations are required for any report, ratio, or cash-flow correction.
- No customer management, production/recipe, stocktake, or bank module is added.
- No new fiscal-year closing blockers are introduced; closing eligibility and `close_fiscal_year` behavior remain unchanged.
- Checklist reconciliation and COGS issues remain warnings only unless separately approved later.
- Existing records, closing journals, locks, and historical reports are preserved.
- All user-facing report titles, labels, formulas, explanations, and warnings are Arabic RTL.

Six-phase implementation sequence (preserved as approved):

| Phase | Scope | Tests / exit condition |
|---|---|---|
| **Phase 1** | Reporting foundation; shared P&L calculator; corrected P&L (401 − 501 gross; 402 below); Financial Position; Opening Balances; warnings/report envelope; annual registry and read commands/permissions skeleton | Core tests for P&L gross/support separation, FP current-result presentation, opening ties, permissions, Arabic labels; full suite green |
| **Phase 2** | Annual Trial Balance; General Ledger; Statement of Changes in Equity; corrected Annual Cash Flow Statement with actual flows separated from cash-session adjustments and physical/derived cash reconciliation | Statement tests including cash-flow classification, opening/actual/adjustments/closing reconciliation, physical count/derived bridge, closed-year P&L visibility; full suite green |
| **Phase 3** | Book year-end inventory valuation (not physical); AR report with three separated sections and no customer-balance claims; AP/debts as-of with dated payments and aging; annual Cash Reconciliation Summary | Tests for inventory 104 reconciliation without physical claim, AR dated settlements and no customer aging, AP dated payments vs current remaining balance, cash coverage/method counts; full suite green |
| **Phase 4** | Anomaly Review; Year-End Checklist (warnings only, reusing preview); Annual Financial Ratios core calculator and all eight indicators including unavailable states and auxiliary proxy | Tests for every ratio formula, denominator/availability guards, current ratio unavailable, actual operating days unavailable, COGS warnings, checklist does not change close eligibility; full suite green |
| **Phase 5** | Annual performance reports: Sales, Expense, Purchases, Wastage, Monthly Financial Trend, with monthly/item/supplier/reason analyses and ledger reconciliations | Tests for aggregations, monthly sums, no double counting of COGS/purchases/wastage/expenses, source reconciliations, warnings; full suite green |
| **Phase 6** | Annual package UI: Reports tabs, summary page including **المؤشرات المالية السنوية**, standalone ratios report, report viewer, charts, fiscal-year selector, Arabic RTL, CSV/print, Fiscal Years checklist integration, comparatives, docs, final verification | Vite/browser RTL and print/CSV verification; build web; full test suite; closing/historical regression checks; all files and formulas reported |

No phase is bypassed. Each phase must pass its focused tests, the complete suite, and fiscal-year closing/historical-report checks before the next phase starts.

Annual reporting acceptance tests:

1. **P&L tests:** gross profit uses only 401 − 501; 402 separate below gross profit; loans/capital/support are not sales; closed-year P&L remains visible and excludes `year_end_close`.
2. **Cash flow tests:** actual operating/investing/financing totals exclude all `cash_session` journals; shortage/overage adjustments appear only in the reconciliation-adjustment section; opening ledger cash + net actual flows + net adjustments = closing ledger cash; last physical count bridge equals closing ledger with residual check; derived closing shown separately and never as counted cash; no-count case handled without a fabricated physical balance; 102 Bank memo/warning tested; existing detailed `cash_flow` report remains valid and clearly distinguished.
3. **Inventory valuation tests:** historical values reconstructed from movements, not current `inventory_items`; 104 reconciliation labelled book-to-book only; report never presents book value as physically verified; current inventory report remains separate.
4. **AR tests:** ledger 103/1031, credit-sales records, and recoverable advances in separate sections; credit sales not presented or aged as confirmed outstanding customer balances; historical recoverable advance outstanding uses settlements dated up to year-end, not current `settled_amount`; required Arabic disclosure present.
5. **AP and cash reconciliation tests:** AP as-of year-end uses original amount minus payments dated up to year-end, not current `remaining_balance`; aging due-date missing warning present; cash summary separates sessions, adjustments, unclosed/absorbed days, and derived sessions.
6. **Ratio tests:** every ratio returns formula, sources, result/unavailable state, explanation, and warning; sales growth unavailable for missing, open, or partial comparative years and zero prior revenue; gross/net margin unavailable when 401 > 0 and 501 = 0; operating expense ratio includes 502–514 excluding 501 and uses 401 only in the denominator; owner withdrawals ratio excludes recoverable advances and is unavailable when net profit ≤ 0; current ratio always unavailable with explicit reason; inventory turnover unavailable when average inventory ≤ 0 or 501 = 0; actual-operating-day average daily sales unavailable while auxiliary proxy is separate and never substituted; no division by zero anywhere.
7. **Closing and migration regression tests:** closing preview/close unchanged; no new blockers from checklist/reconciliation warnings; no schema migration added and existing legacy migration tests stay green; existing baseline tests continue to pass, updating only expectations intentionally changed by corrected presentation.
8. **UI/export verification:** Arabic RTL labels, charts, unavailable states; CSV includes all sections, Arabic headers, BOM, exact decimal NIS, warnings, and ratio unavailable reasons; print layout separates actual cash flows from reconciliation adjustments and ratios from notes; build web and full suite pass.

Relevant files (historical reference): `src-core/services/reports.js`, `src-core/accounting/journal.js`, `src-core/services/fiscal-years.js`, `src-core/services/cash.js`, `src-core/index.js`, `src-core/auth/permissions.js`, `src-core/db/schema.sql`, `src/views/ReportsView.vue`, `src/views/FiscalYearsView.vue`, `src/utils/reportUtils.js`, `src/utils/print.js`, `src/i18n/ar.js`, `src/style.css`, `tests/fiscal-years.test.mjs`, `tests/cash-reports.test.mjs`.

Annual package implementation recorded 2027-01-01:

- Core: `src-core/services/annual-reports.js` (registry, dispatcher, `get_annual_report_list`, `get_annual_report`, `get_annual_package`) and `src-core/services/annual/` (`context`, `profit-and-loss`, `financial-position`, `trial-balance`, `cash-flow`, `inventory`, `receivables`, `payables`, `cash-reconciliation`, `anomaly`, `checklist`, `ratios`, `performance`, `summary`). Commands registered in `src-core/index.js`, declared read-only in `src-core/auth/permissions.js`, available to owner, accountant, and read-only roles.
- Reports delivered: landing `annual_summary` plus the 19 detailed reports listed above.
- UI and export: `src/views/AnnualReportsView.vue` (fiscal-year selector, report cards, KPIs, warnings, section tables, charts, ratio cards, auxiliary proxy, CSV export with UTF-8 BOM, report and package print), periodic/annual tabs in `src/views/ReportsView.vue`, checklist summary/detail in `src/views/FiscalYearsView.vue`, Arabic strings in `src/i18n/ar.js`, styles and print rules in `src/style.css`, CSV helpers in `src/utils/reportUtils.js` and `src/utils/format.js`.
- No schema migration was needed; existing accounting records, closing behavior, fiscal-year locks, and prior baseline preserved.
- Tests: `tests/annual-foundation.test.mjs`, `tests/annual-statements.test.mjs`, `tests/annual-control.test.mjs`, `tests/annual-ratios.test.mjs`, `tests/annual-performance.test.mjs`, `tests/annual-package.test.mjs`.

### 5.15 Local Users, Roles, and Authentication

Add local multi-user sign-in and role-based authorization to the Windows accounting application. This is an offline desktop authentication system: do not add a hosted identity provider, external server, network login, cloud service, or browser-based authentication. Keep the existing Vue 3 + Tauri + Node sidecar + SQLite architecture and Arabic RTL interface.

This task adds access control for users of the application. It does **not** encrypt the SQLite database or protect it from a person who has direct filesystem access, Windows administrator access, or the ability to replace/modify the installed application. Document this local-desktop threat boundary; do not describe JWT as database encryption.

Approved direction and implementation defaults:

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

Authorization model:

Define a centralized, explicit permission catalog in the core. At minimum cover:

- `dashboard.view`, `reports.view`, `accounts.view`
- create/list/edit/void permissions for sales, purchases, wastage, expenses, funding, withdrawals, liabilities, and liability payments
- `cash.view`, `cash.close`
- `settings.view`, `settings.edit`, `backup.create`, `backup.restore`
- `users.view`, `users.manage`, `security_audit.view`, `sessions.revoke`

Map each command in `src-core/index.js` to its required permission. Commands without an explicit permission declaration must fail closed once authentication is enabled. Enforce authorization in the shared core command path for the development bridge, Tauri sidecar, and CLI. Denied commands must perform no business writes.

The unauthenticated command surface is limited to checking first-run setup state, creating the first owner when no user exists, login, and the minimum token refresh/logout operations needed to establish or end a session. Validate these commands separately and do not expose a generic unauthenticated bypass.

The scheduled automatic-backup task is a pre-existing non-interactive system operation and must continue to work without an interactive user login. Its only unauthenticated route is the dedicated `executeScheduledBackup` core entry point used by `src-core/auto-backup.mjs`. Ordinary IPC/CLI requests cannot assert this authority. Do not add a generic authorization bypass. Document that a process running as the same Windows user can invoke the local script.

SQLite additions (safe migrations that preserve existing accounting data and support existing installations):

`users`:

- `id` primary key
- unique normalized `username`
- `display_name`
- `password_hash` and per-user `password_salt` (or an equivalent versioned encoded hash)
- `role` constrained to the approved role identifiers
- `is_active`
- `failed_login_attempts`, `locked_until`
- `last_login_at`, `created_at`, `updated_at`
- `password_version`, `auth_version` (as implemented for hash versions/session invalidation)
- The database must always retain at least one active owner. Prevent deleting, deactivating, or demoting the last active owner.

`refresh_tokens`:

- `id`, `user_id` foreign key
- `token_hash` only (never the raw refresh token)
- `expires_at`, `revoked_at`, `created_at`, `last_used_at`
- session/family identifier needed to detect refresh-token reuse and revoke the affected token family

`auth_audit_log`:

- `id`, nullable `user_id`, `event_type`, `occurred_at`, `success`, `status`, `message_ar`, `metadata_json`
- indexes by timestamp, user, and event type as appropriate
- no passwords, password hashes, JWTs, refresh tokens, raw command payloads, or financial payload data in audit metadata

Keep this security audit trail distinct from `process_log`. It is not a financial report and must never affect journal entries, balances, or accounting calculations. Schema migrations must be transactional and tested against a pre-auth database.

Token and session requirements:

- Access JWTs must be signed and validated in the core, with a fixed algorithm (no algorithm negotiation), issuer/audience checks, expiration checks, and claims limited to what is needed (user ID, issue/expiry time, token ID, and token type).
- Do not trust role or permission claims from an old token as authoritative. Load the active user/role or otherwise enforce immediate revocation/role-change behavior.
- Refresh tokens must be random, high entropy, stored only as a cryptographic hash, rotated after successful refresh, and revocable. Detect reuse of a rotated token and revoke its session family.
- Logout revokes the refresh token. Owner session management can revoke a user's sessions. Password changes and user deactivation revoke that user's active refresh sessions.
- Expired, malformed, tampered, revoked, inactive-user, and insufficient-permission cases return stable error codes with Arabic user-facing messages.
- Restoring a database backup must not leave pre-restore sessions usable: require re-authentication and revoke/invalidate sessions as part of the restore flow or its immediate safe completion step.

Authentication audit clarity and clear action (approved 2026-12-31):

- `listAuthAudit` joins `users` to expose `username` and `display_name` on every audit row; for events without a linked user (e.g. failed login for an unknown username), it falls back to sanitized `metadata_json.username`.
- `UsersView.vue` adds a **«المستخدم»** column to «سجل الأمان» and displays the username (or `—`).
- `auth.clearAuthAudit` deletes all `auth_audit_log` rows transactionally; command `clear_auth_audit` is owner-only (`OWNER_ONLY`) and returns `{ deleted }`. Clearing itself is recorded as an operational success in `process_log` (not in `auth_audit_log`), so the visible security log becomes empty while the clear action remains traceable.
- UI adds a confirmed «مسح السجل» button in the security audit card header (disabled when empty), with Arabic confirmation/success messages.
- Acceptance: security audit rows show acting username (with fallback for failed logins); only owner can call `clear_auth_audit`; non-owners receive `PERMISSION_DENIED`; after clearing, owner's audit list is empty and accounting tables/balances unaffected.

Login hardening (approved 2027-01-02):

- Stronger password hashing: versioned scrypt v2 (`N=2^17`, `r=8`, `p=1`, 128 MiB work factor, 16-byte random salt, 64-byte hash). Existing v1 hashes (`N=2^14`) still verify and are transparently re-hashed to v2 on next successful login; `changePassword` and user creation use v2. Stored `users.password_version` selects parameters.
- Anti-enumeration login: all credential failures (unknown username, inactive user, wrong password, locked account, malformed input) return the exact same `INVALID_CREDENTIALS` Arabic message. Unknown/inactive usernames and malformed inputs run dummy scrypt work, and failed verifications burn both v2 and v1 work so response timing does not reveal whether a username exists or a legacy hash is present. Locked accounts still verify the supplied password before returning the generic error.
- `tests/auth.test.mjs` checks v2 hashes, legacy v1 verification/upgrade, uniform errors/timing, and no lock/status leak.

User deletion (approved 2027-01-02):

- Owner-only command `delete_user` accepts `{ user_id }`, hard-deletes the user row, and returns `{ deleted: true, id }`; it is registered in `OWNER_ONLY` permissions. Non-owners receive `PERMISSION_DENIED`.
- Guards: the currently signed-in user cannot delete their own account (`SELF_DELETE_FORBIDDEN`), and the last active owner cannot be deleted (`LAST_ACTIVE_OWNER`); unknown IDs return `USER_NOT_FOUND`. Multiple active owners are allowed, so one owner can delete another owner while at least one active owner remains.
- Deleting a user removes their refresh tokens through `ON DELETE CASCADE`; their existing access tokens fail because the user row no longer exists, and the username can be reused.
- Security and financial audit history is preserved: `auth_audit_log.user_id` becomes `NULL` (`ON DELETE SET NULL`) while actor username/display-name snapshots are stored in `metadata_json` (added automatically to new events and backfilled for existing rows before deletion); `listAuthAudit` falls back to them. `money_audit_log.actor_user_id` becomes `NULL` while all actor snapshot columns remain unchanged. The append-only trigger permits only that FK nullification and rejects any other UPDATE/DELETE with `MONEY_AUDIT_APPEND_ONLY`; older databases are migrated on open.
- `UsersView.vue` adds a confirmed «حذف» action per user (disabled for the current user), Arabic success/error messages, and a `user_deleted` security audit event.
- Acceptance tests in `tests/auth.test.mjs` cover successful deletion, access revocation, preserved security/money audit history, self-deletion/last-owner protection, and non-owner denial.

Suggested project structure (historical; actual implementation uses `src/auth/state.js`, `src/auth/sessionStore.js`, `src-core/auth/key-provider.js`, and `src-core/services/auth.js`):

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

Development phases (approved):

1. **Threat model and foundation:** document the local-desktop security boundary; settle protected key/refresh-token storage and the trusted scheduled-backup invocation; add transactional schema migrations and permission catalog.
2. **First-run and credentials:** first-owner setup, password hashing/verification, login, lockout, Arabic setup/login/logout UI.
3. **JWT sessions:** access JWT issue/validation, refresh rotation/reuse detection/revocation, in-memory frontend token handling and protected refresh-token persistence.
4. **Core authorization:** command-to-permission map, fail-closed enforcement, role changes/deactivation, backup/restore and scheduled backup integration.
5. **User and session management:** Arabic owner-only user administration, password changes, session revocation, last-active-owner protection.
6. **Security audit and integration:** persistent security events, Arabic audit UI for owner, process-log privacy checks, backup/restore and accounting-module integration.
7. **Verification:** full auth/authorization suite, all existing tests, Windows Tauri build and manual Arabic RTL smoke tests. Do not proceed between phases until the current phase is tested and reported.

Authentication acceptance tests:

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

Future web deployment boundary (not part of this task):

- A browser deployment needs a trusted backend; it must not receive the JWT signing key. Use server-side signing-key storage and secure `HttpOnly`, `Secure`, `SameSite` session cookies rather than browser LocalStorage.
- Decide separately whether “web support” means a browser on the same PC or a hosted multi-device service. Hosted/shared use requires a central database and a synchronization/migration design; this local SQLite file is not a shared multi-client database.
- Keep business services portable where practical, but do not claim that the current offline desktop build is already a web application.

### 5.16 Settings and Approved Configuration

These are final approved decisions and must be respected:

- Accounting start date: January 1, 2026 by default, manually editable in Settings (not after the first recorded entry).
- Currency: NIS.
- Inventory: Purchases-based only.
- Wastage: separate module (account 514); costed wastage leaves inventory (Dr 514 / Cr 104), finished-product wastage is tracked by quantity with an optional non-journaled estimated value.
- Cash management: Daily balance with reconciliation; missed-day detection and actual/derived/combined late closing; combined close owner-only (approved 2027-01-02).
- Backup: Manual + scheduled daily at 13:00 to `C:\Backup`, keep last 30 days; no cloud.
- Operation: Fully offline.
- Database: SQLite.
- Frontend: Vue.js.
- Desktop application: Tauri for Windows.

Settings requirements:

- Accounting start date is owner-editable and must not be later than the first recorded entry.
- Automatic backup settings and last status persist in the SQLite `settings` table (enabled flag, scheduled time, folder, last automatic backup time/path/status/error); do not use LocalStorage.
- Settings UI (Arabic RTL) exposes automatic backup enable/disable, folder `C:\Backup`, scheduled time 13:00, and last automatic backup result (date/time, file path, success or Arabic error message). Manual Create Backup/Restore remains unchanged.
- Process/error log card is in SettingsView (see §5.13).
- Money-change audit log is read-only for owner in Settings (see `SECURITY.md`); no clear/edit API.

---

## 6. Chart of Accounts

Use the following chart of accounts as the foundation of the system. The implemented seed in `src-core/db/accounts.js` also contains approved later additions; accounts that are not in the original foundation list are marked with their approval status. All seeded accounts are approved; the later additions below were reviewed for actual usage and explicitly approved by the owner on 2027-01-02. No account was deleted, so existing transactions remain valid.

### Assets

| Code | Arabic name | English name | Approval record |
|---|---|---|---|
| 101 | النقدية | Cash | Original §5 |
| 102 | البنك | Bank | Original §5 |
| 103 | ذمم العملاء المدينة | Accounts Receivable | Original §5 |
| 1031 | سلف العائلة المستردة | Family Advances Receivable | Approved 2027-01-02 after owner usage review (recoverable family advances; annual receivables, cash flow, and ratios) |
| 104 | المخزون | Inventory | Original §5 |
| 105 | المعدات | Equipment | Original §5 |
| 106 | مصروفات مدفوعة مقدماً | Prepaid Expenses | Original §5 |

### Liabilities

| Code | Arabic name | English name | Approval record |
|---|---|---|---|
| 201 | ذمم الموردين الدائنة | Accounts Payable | Original §5 |
| 2011 | مصروفات مستحقة | Accrued Expenses | Approved 2027-01-02 after owner usage review (credit salary/accrued-expense postings and annual cash-flow mapping) |
| 2012 | التزامات أخرى | Other Liabilities | Approved 2027-01-02 after owner usage review (other-liability records and annual cash-flow mapping) |
| 202 | القروض المستحقة | Loans Payable | Original §5 |
| 203 | رواتب مستحقة | Salaries Payable | Original §5 |
| 204 | فواتير مستحقة | Utilities Payable | Original §5 |

### Equity

| Code | Arabic name | English name | Approval record |
|---|---|---|---|
| 301 | رأس مال المالك | Owner Capital | Original §5 |
| 302 | سحوبات المالك | Owner Drawings | Original §5 |
| 3021 | سحوبات العائلة | Family Withdrawals | Approved 2027-01-02 after owner usage review (family-withdrawal reporting and annual reports) |
| 3022 | سحوبات أخرى | Other Withdrawals | Approved 2027-01-02 after owner usage review (other-withdrawal reporting and annual reports) |
| 303 | أرباح سنوات سابقة | Retained Earnings | Approved in Fiscal Year-End Closing design decision #2 (2027-01-01) |

### Revenue

| Code | Arabic name | English name | Approval record |
|---|---|---|---|
| 401 | إيرادات المبيعات | Sales Revenue | Original §5 |
| 402 | دعم غير قابل للرد وإيرادات أخرى | Non-repayable Support & Other Income | Approved 2027-01-02 after owner usage review (non-repayable support/other income; separate below gross profit in P&L) |

### Expenses

| Code | Arabic name | English name | Approval record |
|---|---|---|---|
| 501 | تكلفة البضاعة المباعة | Cost of Goods Sold | Original §5 |
| 502 | الأجور | Wages | Original §5 |
| 503 | مصروف الكهرباء | Electricity Expense | Original §5 |
| 504 | مصروف الحطب | Wood Fuel Expense | Original §5 |
| 505 | مصروف المياه | Water Expense | Original §5 |
| 506 | مصروف التغليف | Packaging Expense | Original §5 |
| 507 | مصروف الصيانة | Maintenance Expense | Original §5 |
| 508 | مستلزمات التنظيف | Cleaning Supplies | Original §5 |
| 509 | مصروف النقل | Transportation Expense | Original §5 |
| 510 | مصروف التسويق | Marketing Expense | Original §5 |
| 511 | مصروف الإيجار | Rent Expense | Original §5 |
| 512 | مصروف الغاز | Gas Expense | Original §5 |
| 513 | مصروفات أخرى | Other Expenses | Original §5 |
| 5131 | فرق التسوية النقدية | Cash Reconciliation Shortage | Approved 2027-01-02 after owner usage review (cash-closing shortage postings and annual reporting) |
| 514 | مصروف الهالك والفاقد | Wastage Expense | Approved in Wastage Module task (2026-12-30) |

The original list in §5 of the archived project file listed 101–106, 201–204, 301–302, 401, and 501–514 (with 514 described as approved subaccount). The full table above is the current seeded chart.

---

## 7. Accounting Rules and Automatic Journal Entries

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

**Total Debits = Total Credits.**

Never allow unbalanced journal entries.

Additional approved journal rules:

- Every transaction automatically generates balanced journal entries; editing or voiding must correctly update accounting effects and never create duplicate journal entries.
- Exactly one active (non-voided) journal entry exists per reference (`uq_journal_active_ref`); voided entries can be replaced by a corrected one.
- `year_end_close` is a balanced closing entry closing 401/402 and 501–514 into 303; zero-activity years post no synthetic closing journal.
- Manual COGS consumption: Dr 501 / Cr 104; voids reverse and restore inventory.
- Fixed assets: cash purchase Dr 105 / Cr 101; credit purchase Dr 105 / Cr 201 + linked liability; owner in-kind contribution Dr 105 / Cr 301; owner cash capital Dr 101 / Cr 301.
- Withdrawals: owner/family/other Dr 302/3021/3022 / Cr 101; recoverable advance Dr 1031 / Cr 101, settlement Dr 101 / Cr 1031.
- Credit expenses create accrued-expense liability (e.g., salaries/expense to 2011 or relevant account) and credit purchase creates 201; payments reduce liability and cash.
- Cash close differences are posted as reconciliation adjustments (via `cash_session`), not operating/investing/financing cash flows in the annual statement.
- Pricing Analysis never posts journal entries.

---

## 8. SQLite Database Architecture

Design a structured and scalable SQLite database.

Original suggested core tables:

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

Current implemented schema additions (all in `src-core/db/schema.sql`, with transactional safe migrations in `src-core/db/connection.js`):

- `cogs_entries`, `cogs_entry_lines` — manual COGS consumption.
- `withdrawal_settlements` — dated recoverable-advance settlements.
- `process_log` — local failed-operation/operational-event log (indexes on `occurred_at` and `(level, occurred_at)`).
- `users`, `refresh_tokens`, `auth_audit_log` — local authentication/authorization/security audit.
- `fiscal_years` — annual closing and fiscal-year lock.
- `pricing_analyses` — isolated analysis-only pricing scenarios.
- `fixed_assets` — fixed asset register tied to account 105.
- `idempotency_keys` — per-command/actor/key request deduplication (unique `(command, actor_user_id, idempotency_key)`, canonical request hash).
- `money_audit_log` — append-only financial/stock mutation audit trail with actor snapshots and `BEFORE UPDATE`/`BEFORE DELETE` triggers raising `MONEY_AUDIT_APPEND_ONLY`.
- `cash_sessions` additional columns for missed/late closing: `actual_counted_balance`, `derived_balance`, `closing_method`, `closing_status`, `actual_source`, `is_late`.
- `sales.product_name` optional descriptive field.
- `expenses.category` CHECK includes `salaries`.
- `inventory_movements.movement_type` includes `wastage` and `wastage_entry_id`; `cogs_entry_id` links consumption.
- `cash_movements` is a view derived from active journal lines on account 101.

Migration requirements:

- Schema creation is additive and idempotent; existing installations upgrade safely on open (`CREATE TABLE IF NOT EXISTS`, additive columns, rebuild migrations where SQLite CHECK constraints must change) and preserve accounting data.
- Every financial/stock write is transactional; nested savepoints are supported by `withTransaction`.
- Money/stock audit insertion is inside the same outer transaction as the mutation; if audit insertion fails, the whole change rolls back with Arabic `MONEY_AUDIT_FAILED` (except restore_backup, whose audit row is appended to the freshly restored database after restore).
- Idempotency keys are checked and recorded inside each service's existing `BEGIN IMMEDIATE` transaction; covered creation commands include: `create_sale`, `create_purchase`, `create_cogs_entry`, `create_wastage_entry`, `create_expense`, `create_funding`, `create_asset`, `create_withdrawal`, `settle_withdrawal`, `create_liability`, `record_liability_payment`, `close_cash_session`.
- Idempotency key validation: 8–128 characters, canonical SHA-256 request hash excluding key/actor fields, conflict error `IDEMPOTENCY_KEY_CONFLICT` in Arabic. A key identifies one client intent; different keys with identical payloads remain two intentional records. Updates/voids are unchanged (double void already rejects; edits repost once).
- Frontend keys are per user intent via `createFormIntent()`; each creation form holds one intent and rotates only on confirmed success/form reset or discard/new entry. Retry after lost response with unchanged form returns original; editing after lost-response success is rejected with conflict and never auto-resends under a fresh key. No key sent = legacy behavior for direct API/CLI callers.
- Process log is best-effort and logging failures never throw or fail a command.

---

## 9. Backup and Restore

Backup is manual, plus one scheduled daily automatic backup (approved 2026-12-30). Cloud backups remain prohibited.

Required features:

- Create Backup button.
- Save a copy of the SQLite database (using `VACUUM INTO` via existing `createBackup()`/`create_backup`).
- Allow the user to select the backup destination.
- Restore from an existing backup.
- Validate database integrity before restoring (`PRAGMA integrity_check` must be `ok`, required tables must exist, all journal entries must be balanced).
- Scheduled daily automatic backup at 13:00 to `C:\Backup`, keeping the last 30 days of automatic backups.

Do not implement cloud backups.

### 9.1 Scheduled Daily Automatic Backup (approved 2026-12-30)

Automatically save a consistent copy of the live SQLite database every day at 13:00 (1:00 PM) into `C:\Backup`, in addition to manual backup. The system remains fully offline and local: no cloud backups and no network access.

Approved defaults:

- Schedule: daily at 13:00.
- Destination: `C:\Backup\` (create the folder if it does not exist).
- Retention: keep the last 30 days of automatic backups; manual backups are never deleted automatically.
- Trigger: Windows Task Scheduler, plus an in-app catch-up on startup if the scheduled backup was missed.

Requirements:

1. Reuse the existing backup engine — `create_backup` / `createBackup()` (`VACUUM INTO`) in `src-core/services/backup.js`, exposed in `src-core/index.js`. Do not duplicate backup logic in Rust, Vue, or the scheduler script; the scheduled job runs `node src-core/auto-backup.mjs`, which invokes the core `run_scheduled_backup` command built on `createBackup()`.
2. Automatic backup files use the distinct name pattern `zaytouna-backup-auto-YYYY-MM-DD-HHMMSS.sqlite`, so they can be told apart from manual backups. Never overwrite an existing backup file or the live database file.
3. Validate every automatic backup after creation with existing validation (`validate_backup`: `integrity_check` must be `ok`, required tables must exist, and all journal entries must be balanced). Count the backup as successful only if validation passes; on failure, delete the partial file and record an Arabic error/status.
4. Register a Windows Task Scheduler job that runs the backup daily at 13:00 (when the user is signed in) even if the application is closed. The Settings toggle enables/disables automatic backup by registering/removing this job with fixed arguments (no shell injection). If registration fails, show an Arabic error in Settings; manual backup must keep working.
5. Catch-up: on application startup, if the scheduled time (13:00) has passed and no valid automatic backup exists for today, create one. The catch-up check must prevent duplicates — repeated launches on the same day create at most one automatic backup for that day's scheduled slot.
6. Retention pruning: after a successful validated automatic backup, delete only files matching the automatic naming pattern (`zaytouna-backup-auto-*.sqlite`) in `C:\Backup` that are older than 30 days. Never delete manual backups, the live database, or unrelated files.
7. Settings UI (Arabic, RTL): enable/disable automatic backup, show the folder (`C:\Backup`), the scheduled time (13:00), and the result of the last automatic backup (date/time, file path, success or Arabic error message). Manual Create Backup / Restore behavior is unchanged.
8. Persist the automatic-backup settings and last status in the SQLite `settings` table (enabled flag, scheduled time, folder, last automatic backup time/path/status). Do not use LocalStorage. Operation remains fully offline.
9. Failure handling: folder-creation, disk, permission, or database errors must not crash the application or corrupt the live database. Record the Arabic error and surface it the next time Settings is opened (or as an app notification).
10. On Windows, automatic backup folder permissions are hardened before scheduled backup creation: ACL restricted to the current user's SID, `SYSTEM`, and `Administrators` (removing inherited `Authenticated Users`/`Users` grants), applied to existing `C:\Backup` and automatic backup files.

Acceptance tests:

- Manually run the scheduled job (test override of time): a file appears in `C:\Backup` and passes `validate_backup`.
- Close the application before 13:00 (PC on and signed in): the Task Scheduler job still creates that day's backup.
- Simulate a missed day (no automatic backup for today, current time past 13:00): opening the app creates exactly one catch-up backup; launching again the same day creates none.
- Seed an automatic backup older than 30 days next to a manual backup in `C:\Backup`: only the old automatic file is deleted.
- Validation-failure case: the partial file is not counted as a successful backup and an Arabic status is shown in Settings.
- Disable automatic backup in Settings: the Task Scheduler job is removed and no new automatic backups are created; manual backup/restore still work.
- Existing manual backup/restore flows and `npm test` still pass; automated tests cover automatic filename pattern, catch-up decision, retention pruning, and Windows ACL hardening in the core layer independent of the UI.
- Backup settings defaults: disabled, 13:00, `C:\Backup`, 30 days.

---

## 10. User Interface, UX, and Navigation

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

### 10.1 Sidebar groups (current approved navigation, 2027-01-01)

The sidebar is grouped by owner workflow into Arabic section headings displayed as accordion dropdown menus. This supersedes the original flat 12-item list; the current implementation has 16 pages in 7 groups.

| Group key | Arabic heading | Pages |
|---|---|---|
| `main` | الرئيسية | لوحة التحكم |
| `daily` | العمليات اليومية | المبيعات، المشتريات، الهالك والفاقد، المصروفات، السحوبات |
| `finance` | التمويل والديون والأصول | التمويل والدعم، الالتزامات والديون، الأصول ورأس المال |
| `closing` | النقدية والإقفالات | إدارة النقدية، السنوات المالية |
| `reports` | التقارير والحسابات | التقارير، دليل الحسابات |
| `tools` | الأدوات | تحليل التسعير |
| `system` | النظام | الإعدادات، إدارة المستخدمين |

Accordion/navigation requirements:

- Each visible group renders as an accordion dropdown; heading is a real `<button class="nav-section-toggle">` with `aria-expanded`/`aria-controls`; clicking toggles it and only one section stays open at a time.
- A watcher on active page always opens the section containing it (including first load/hash deep links); a small active dot on the heading marks current page's section while collapsed.
- Role filtering is unchanged — sections with no visible page for the role (e.g., most groups for read-only users) are omitted entirely.
- Original `ar.nav` order is unchanged because several views rely on hard-coded `ar.nav[n]` indices for titles; grouping is presentational metadata (`navGroups`, per-item `group`).
- «إدارة المستخدمين» uses a distinct `users` icon (not the settings gear).
- `Icon.vue` has `chevronDown` icon rotating 180° when open and distinct `users` icon.
- Acceptance: every one of the 16 nav keys appears in exactly one group; flattening groups reproduces original `ar.nav` order; accordion behavior verified; full suite/build pass.

Original flat navigation list (historical, superseded by the grouped navigation above):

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

---

## 11. Accounting Accuracy Limitations and Scope Boundaries

### 11.1 Inventory and Cost of Goods Sold

Using a purchases-based inventory system does not mean that all purchases should automatically become expenses in the same period.

The system must account for the remaining inventory balance when calculating Cost of Goods Sold and profit.

**Approved wording:** “Manual COGS consumption entries are supported. There is no production or recipe-based inventory consumption tracking, so COGS (501) depends on manual entries and may be incomplete.”

Clearly communicate the limitations of profit accuracy; keep COGS limitations visible in affected reports. Never imply ledger reconciliation proves physical inventory accuracy.

### 11.2 Family Withdrawals

Distinguish between:

- Money taken by family members that is not expected to be repaid.
- Money taken as an advance or loan that is expected to be recovered.

The first should be classified as an appropriate owner withdrawal or distribution, depending on the accounting structure.

The second should be recorded as Accounts Receivable.

### 11.3 Other explicit limitations/scope decisions

- No customer management, production/recipe, stocktake, or bank module is added by the reporting task.
- No current/non-current asset/liability classification or maturity split exists; this keeps the current ratio **غير متاح** and average daily sales based on actual operating days **غير متاح**.
- Inventory valuation at year-end is historical book value from movements, not a physical count; reconciliation to 104 does not prove physical existence, condition, completeness, or net realizable value.
- No depreciation, no asset disposal, and no full opening balance sheet in the Fixed Assets version.
- Pricing Analysis is analysis-only and never linked to real system costs or COGS.
- No web hosting or shared-data synchronization is implemented; future web deployment requires a trusted backend as described in §5.15.
- No cloud backups, no external services, no network access during normal operation.

### 11.4 Money-change audit, CSV/CSP, errors, input limits (approved 2027-01-02)

- **Money-change audit trail:** append-only `money_audit_log` table in `src-core/db/schema.sql` (actor id + username/display-name/role snapshot, command, reference type/id, status, Arabic summary, whitelisted details JSON; `BEFORE UPDATE`/`BEFORE DELETE` triggers abort with `MONEY_AUDIT_APPEND_ONLY`). New `src-core/services/money-audit.js` (`recordMoneyChange`, `listMoneyAudit`). Dispatcher records a row after every successful financial/stock mutation (`create/update/void` for sales, purchases, expenses, funding, assets, withdrawals, liabilities, liability payments, COGS, wastage, withdrawal settlement, cash-session close, fiscal-year close, restore backup) with the authenticated actor. New owner-only `list_money_audit` command; Settings UI shows owner-only read-only log with time, user, operation, amount, reference. No clear/edit API.
- **Transactional audit:** `withTransaction` supports nested savepoints; dispatcher wraps every money/stock handler and its money audit insert in one outer transaction. If audit insert fails, whole change rolls back and command returns Arabic `MONEY_AUDIT_FAILED`. `restore_backup` replaces database file itself, so its audit row is appended to freshly restored database after restore. Idempotent replays skip a second audit row.
- **CSV formula injection:** `reportToCsv` in `src-core/services/reports.js` and frontend `csvEscape` prefix string cell values starting with `=`, `+`, `-`, `@`, tab, or CR with `'`; numeric values (including negative numbers) unchanged.
- **CSP:** `src-tauri/tauri.conf.json` sets a restrictive production `csp` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`) and separate dev `devCsp` allowing Vite HMR WebSocket/HTTP on 127.0.0.1:5173 and local bridge port 47821.
- **Error hardening:** raw `new Error` in reports replaced with Arabic `AppError` codes (`INVALID_DATE_PRESET`, `UNKNOWN_REPORT`); dispatcher no longer returns raw internal error messages (`INTERNAL_ERROR` returns generic Arabic text); CLI returns generic Arabic `BAD_REQUEST` for malformed JSON and generic error for unexpected failures; auto-backup and annual-report errors no longer append raw technical messages; annual-report unknown-key errors no longer echo the key.
- **Input limits:** shared `MAX_TEXT_LENGTH = 500` enforced by `normalizeText` (`TEXT_TOO_LONG`), shared `MAX_LIST_ITEMS = 200` enforced by `assertListLimit` (`TOO_MANY_ITEMS`) for purchase/COGS/wastage lines and pricing ingredients, dispatcher request JSON limit (`PAYLOAD_TOO_LARGE`, 200 KB), CLI stdin limit (1 MB), generic command lookup/echo hardening.
- **Money audit acceptance:** records authenticated actor snapshots for successful money/stock changes and denies non-owner reads; rolls back money/stock change when audit row cannot be written; logs every create, edit, void, close mutation with acting user and no duplicates on retry; CSV guard leaves numeric negatives intact; CSP production/dev config present; Arabic errors/input limits enforced; full suite and build pass.

---

## 12. Development Rules, Security Hardening, and Development Phases

### 12.1 Important Development Rules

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

Additional development/review process requirements:

- Analyze specifications; identify accounting/technical conflicts; propose project folder/file structure; design SQLite schema; explain transaction-to-journal connection; define phases/testing strategy before implementation. Start with the database architecture and accounting engine; do not jump directly into frontend development. After the architecture is approved, begin implementing Phase 1.
- Produce real, working project files, not just examples or theoretical code.
- At end of each phase: list files created, explain completed/remaining work, run tests; do not proceed to next phase until current phase is verified.
- In security hardening: apply only the approved audit fixes, one at a time; stop after each fix to report changes and test results; history rewriting/force-push requires separate explicit owner approval.
- Never print a full secret; never use production data for tests.
- Documentation-only changes must not alter code.

### 12.2 Development Roadmap

Implement the project in the following phases:

**Phase 1: Foundation**

- Initialize the project.
- Configure Vue, Vite, and Tauri.
- Configure SQLite.
- Create the Chart of Accounts.
- Implement the accounting journal engine.
- Build the Arabic interface.

**Phase 2: Core Transactions**

- Sales.
- Purchases.
- Wastage (lost dough / bad-quality bread).
- Expenses.

**Phase 3: Financial Management**

- Funding and Support.
- Withdrawals.
- Liabilities and Debts.

**Phase 4: Cash Management**

- Cash management system.
- Daily closing.
- Cash reconciliation.

**Phase 5: Reporting**

- Reports.
- Dashboard.
- Profit and Loss.
- Financial Position.

**Phase 6: Finalization**

- Backup and Restore (manual + scheduled daily automatic backup).
- Comprehensive testing.
- Build a Windows installation package.

**Final Objective:** Build a real, locally operated accounting system for Al-Zaytouna Pastries that is easy to use for a solo business owner and accurately records money, sales, purchases, expenses, withdrawals, debts, and profits.

### 12.3 Security Hardening, Idempotency, Audit, and Release Changes (approved 2027-01-02)

See `SECURITY.md` for detailed security decisions, risks, and limitations. Normative functional requirements added:

- **Duplicate-request prevention:** idempotency keys for all money/stock creation commands (covered commands listed in §8); duplicate requests with same key return original record; key reuse with changed payload rejects `IDEMPOTENCY_KEY_CONFLICT`; frontend per-intent keys as described in §8.
- **Owner-only combined cash close** and **dev-bridge first-owner block** are specified in §5.9 and `SECURITY.md`.
- **Money-change audit, CSV/CSP, error/input limits** are specified in §11.4 and `SECURITY.md`.
- **Login hardening, backup ACLs, release-artifact checks** are specified in §5.15, §9, and `SECURITY.md`.
- **Build file-lock guard:** `scripts/lib/build-guard.mjs` runs before builds (via `scripts/build-pc.mjs` and `scripts/tauri.mjs build`), stops/terminates stale builds and target app instances, deletes partial NSIS/WIX staging, takes its own lock, sets `AZ_BUILD_GUARD_ACTIVE=1`, and retries when a target app blocks build. `scripts/tauri.mjs build` defaults to `--bundles nsis` when no `--bundles` flag is given; MSI/all remain opt-in via `npm run build:pc:msi`/`npm run build:pc:all`.
- **Git/build safety:** see `SECURITY.md`; build commits only explicitly staged safe files, blocked paths rejected, never sweep untracked files.

---

## 13. Approved Decisions Index

This index maps approved decisions to their current location; the archive remains the historical record.

| Date | Decision/task | Where reflected now |
|---|---|---|
| Original | Project foundation, Arabic RTL, offline Windows desktop, stack, modules 4.1–4.10, chart, journal, DB, backup, UI, config, development rules, roadmap | This `SPEC.md` (with later amendments; original preserved in archive) |
| 2026-12-30 | Scheduled Daily Automatic Backup | `SPEC.md` §9.1; `SECURITY.md`; `CHANGELOG.md` |
| 2026-12-30 | Wastage Module — lost dough and bad-quality bread | `SPEC.md` §5.4; `CHANGELOG.md` |
| 2026-12-31 | Forgotten Daily Cash Close — detection, warning, late closing; owner-only combined-close refinement approved 2027-01-02 | `SPEC.md` §5.9.1; `CHANGELOG.md`; `SECURITY.md` |
| 2026-12-31 | Process and Error Log for failed operations | `SPEC.md` §5.13; `SECURITY.md`; `CHANGELOG.md` |
| 2026-12-31 | Local JWT Authentication and Role-Based Authorization | `SPEC.md` §5.15; `SECURITY.md`; `CHANGELOG.md` |
| 2026-12-31 | Sales product name, security-audit clarity and UI polish | `SPEC.md` §5.2/§5.15; `CHANGELOG.md` |
| 2026-12-31 | Windows PC build file-lock failure prevention/recovery | `SPEC.md` §12.3; `SECURITY.md`; `CHANGELOG.md` |
| 2027-01-01 | Fiscal Year-End Closing | `SPEC.md` §5.10; `CHANGELOG.md` |
| 2027-01-01 | Annual Financial Reporting Package (summary + 19 reports, ratios, corrections) | `SPEC.md` §5.14; `CHANGELOG.md` |
| 2027-01-01 | Pricing Analysis and Recipe Costing Upgrade | `SPEC.md` §5.12; `CHANGELOG.md` |
| 2027-01-01 | Salaries Expense Category (502) | `SPEC.md` §5.5; `CHANGELOG.md` |
| 2027-01-01 | Fixed Assets & Owner Capital | `SPEC.md` §5.11; `CHANGELOG.md` |
| 2027-01-01 | Organized Sidebar Navigation — grouped accordion sections | `SPEC.md` §10.1; `CHANGELOG.md` |
| 2027-01-02 | Security Hardening After Code Audit (Git containment, dev-bridge secret/origin, idempotency, owner-only combined close, first-owner block) | `SECURITY.md`; `SPEC.md` §5.9.1/§12.3; `TASKS.md`; `CHANGELOG.md` |
| 2027-01-02 | Money-change audit, CSV/CSP, error messages, input limits, transactional audit, frontend CSV guard | `SPEC.md` §11.4; `SECURITY.md`; `CHANGELOG.md` |
| 2027-01-02 | Login hardening, backup folder ACLs, release-artifact checks | `SPEC.md` §5.15/§9; `SECURITY.md`; `TASKS.md`; `CHANGELOG.md` |
| 2027-01-02 | Deferred report enhancements verified implemented and moved to current requirements/changelog | `SPEC.md` §5.14.1; `CHANGELOG.md` |
| 2027-01-02 | Accounts `1031`, `2011`, `2012`, `3021`, `3022`, `402`, `5131` approved after usage review (no accounts deleted) | `SPEC.md` §6; `TASKS.md` |
| 2027-01-02 | Periodic P&L gross profit aligned to annual method (401 − 501; 402 separate below; net profit matches) — approved and implemented | `SPEC.md` §5.14/§5.14.1; `CHANGELOG.md` |
| 2027-01-02 | Sales Breakdown grouped by optional `product_name`, unnamed sales under Arabic «غير محدد» — approved, implementation tracked in `TASKS.md` | `SPEC.md` §5.14/§5.14.1; `TASKS.md` |
| 2027-01-02 | Sidebar navigation: Withdrawals moved from التمويل والديون والأصول to العمليات اليومية | `SPEC.md` §10.1; `README.md`; `CHANGELOG.md` |
| 2027-01-02 | Sidebar navigation: new الأدوات group added; تحليل التسعير moved to it from التقارير والحسابات | `SPEC.md` §10.1; `README.md`; `CHANGELOG.md` |
| 2027-01-02 | User deletion: owner-only `delete_user` hard delete with self/last-owner guards and preserved audit history | `SPEC.md` §5.15; `docs/SECURITY.md`; `CHANGELOG.md` |
