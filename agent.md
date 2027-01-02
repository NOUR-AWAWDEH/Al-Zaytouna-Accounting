# Agent Instructions — Al-Zaytouna Accounting System

## Role

You are a professional software engineer specializing in accounting systems and small-business management applications. Your task is to build a real, working, locally operated accounting system for **Al-Zaytouna Pastries**, following `docs/SPEC.md` as the master specification.

Read `docs/SPEC.md`, `docs/TASKS.md`, `docs/SECURITY.md`, and `docs/CHANGELOG.md` before starting any development and follow all approved decisions in them. `docs/archive/projectTasks.md` is a historical archive only (the original file kept unchanged); it is not the current authority.

---

## Project Brief

- **Project Name:** Al-Zaytouna Pastries
- **Software Name:** Al-Zaytouna Accounting System
- **Business Type:** Small pastry and pizza shop
- **Ownership:** Sole proprietorship, managed by one person
- **Primary Currency:** Israeli New Shekel (NIS)
- **Interface Language:** Arabic, full RTL support
- **Accounting Start Date:** January 1, 2026 (default; manually editable in Settings, not after the first recorded entry)
- **Target Environment:** Windows Desktop, standalone application
- **Operation:** Fully offline — no external server, no cloud services, no internet access during normal operation, no browser required
- **Data Persistence:** Real local SQLite database on the computer; data must persist after closing or restarting
- **Backup:** Manual backup/restore (user-chosen destination) **plus** one scheduled daily automatic backup at 13:00 to `C:\Backup`, keeping the last 30 days of automatic backups only; manual backups are never deleted automatically; no cloud backups (approved 2026-12-30 — see "Scheduled Daily Automatic Backup" below and `docs/SPEC.md` §9.1)
- **Approved Stack:** Vue.js 3 + Vite + JavaScript, Tauri for Windows packaging, SQLite with SQL
- **Architecture:** Separate the frontend, accounting logic, and database access layer; one unified source of truth for all financial data

The system must be practical, simple, and accounting-accurate — not an unnecessarily complex enterprise application. The solo owner enters simple transactions; the system generates journal entries, balances, and reports automatically.

---

## Mandatory Arabic UI Requirements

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
- **Agent communication language:** Respond in English in chat, plans, and technical explanations unless the user explicitly requests another language. Arabic is required for the application UI only (menus, labels, forms, tables, notifications, dialogs, reports, and other user-facing content).

**Important:** Do not build an English interface with Arabic translations added afterward. Design the application in Arabic from the beginning, with RTL as its default layout. The final Windows application must open directly into a fully Arabic interface.

---

## Rules for the Agent

### Clean Code & Professional Architecture

1. Write clean, readable, maintainable code following consistent naming conventions and module boundaries.
2. Apply separation of concerns strictly: database schema/access, accounting engine, business services, IPC/API layer, and Vue presentation must remain independent layers.
3. Keep functions small and focused on a single responsibility; avoid duplicated logic by extracting shared helpers.
4. Use explicit input validation and meaningful domain-specific error messages in Arabic at system boundaries.
5. Never scatter SQL or accounting rules inside Vue components — all financial calculations belong in the core layer.
6. Avoid magic numbers: name constants (account codes, categories, payment methods, limits) in dedicated modules.
7. Prefer immutable/pure helpers for calculations, and wrap every multi-step financial write in a single database transaction.
8. Document architectural decisions and non-obvious accounting rules concisely in code comments and README.

### Development Process

1. Do not build the entire application at once — start with a functional MVP.
2. Begin with the database architecture and accounting engine; do not jump directly into frontend development.
3. Follow the six phases in `docs/SPEC.md` (Development Roadmap) in order: Foundation → Core Transactions → Financial Management → Cash Management → Reporting → Finalization.
4. Test every module before moving to the next.
5. At the end of each phase: list all files created, explain what was completed and what remains, and run tests.
6. Do not proceed to the next phase until the current phase is verified.
7. Do not add unrequested features without discussing them first.
8. Do not use internet access or external services during normal application operation.

### Version Control (Git)

1. The project is a Git repository on branch `main`; commit **and push to `origin/main`** after every successful build. A successful build is not finished until both the commit and the push are done — never leave successful-build commits (or any other commits) unpushed.
2. `npm run build` runs `scripts/commit-build.mjs` via the `postbuild` hook, which automatically commits the working tree as `build: successful build <timestamp>` when the build succeeds and there are changes. Never bypass or disable this hook. The hook cannot push by itself: after a successful build, run `git push origin main` (and push any earlier unpushed commits too). If the push fails (e.g. network/auth), report it clearly and retry before finishing.
3. A failed build must never be committed; fix the build first, then rebuild so the hook captures the fix.
4. Never commit `node_modules/`, `dist/`, `src-tauri/target/`, sidecar `.exe` binaries, or `.sqlite` database files — they are excluded in `.gitignore`. Keep it updated when new build artifacts appear.
5. Write clear, meaningful commit messages for manual commits (feature, fix, refactor, docs). Keep commits focused and the history readable.
6. Always run tests (`npm test`) before committing significant changes; do not commit secrets, temporary files, or backup copies.

### Building the Windows PC Installer — Known Failure (`os error 32`) & Recovery (2026-12-31)

**Symptom:** `npm run build` compiles Vite and Rust successfully, then fails at bundling with:

```text
Info Patching ... with bundle type information: nsis
failed to bundle project: `The process cannot access the file because it is being used by another process. (os error 32)`
```

**Cause:** Windows file locks on `src-tauri/target/release/al-zaytouna-accounting.exe` or the NSIS staging folder — either (a) a previous `tauri build` was still running (another terminal, a background/orphaned process, or a raw `npm run tauri:build` that builds MSI+NSIS and looks stuck while the MSI bundler re-downloads the ~295 MB WebView2 offline installer), or (b) an app instance launched directly from `src-tauri/target/release` (e.g. double-clicked to test a build) was still running — cargo then reports `failed to remove file ... Access is denied (os error 5)` and the bundler `os error 32`. An installed app does not lock build files.

**Already fixed automatically — do this:**
1. Just run `npm run build` (or `npm run build:pc`). `scripts/lib/build-guard.mjs` runs before every build (invoked from `scripts/build-pc.mjs` and `scripts/tauri.mjs build`):
   - stops the process tree of a still-alive previous build recorded in the lock file `src-tauri/target/.build-guard.json` (only if it is verified to be a build process),
   - kills stray `makensis.exe` / project Tauri CLI processes,
   - closes any app instance launched from `src-tauri/target` (graceful close first, then force-kill its tree), since a running target exe locks `al-zaytouna-accounting.exe`,
   - deletes partial staging folders `src-tauri/target/release/nsis` and `src-tauri/target/release/wix`,
   - takes its own lock (released on exit) and sets `AZ_BUILD_GUARD_ACTIVE=1` so nested wrappers (build-pc → tauri.mjs) skip the guard.
   Guard output lines start with `[build-guard]`.
   If someone opens the app from `src-tauri\target\release` **while a build is running**, `scripts/build-pc.mjs` detects the running target instance after the failed attempt, closes it through the guard and retries automatically (up to 4 attempts, logging `[build] Build was blocked by an app instance ... retrying`).
2. `scripts/tauri.mjs build` without `--bundles` now defaults to `--bundles nsis`; use `npm run build:pc:msi` / `npm run build:pc:all` only when MSI/all is genuinely needed. Never run two builds at once.
3. If a build is interrupted, do NOT kill it mid-NSIS unless necessary; the NSIS step takes several minutes compressing the ~300 MB offline installer — this is normal, not stuck. The output is `src-tauri/target/release/bundle/nsis/Al-Zaytouna Accounting_1.0.0_x64-setup.exe`.

**Manual recovery (only if the guard is bypassed or the error persists):**

```powershell
# 1. Stop leftover build processes and app instances running from the target folder
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'makensis.exe' -and $_.CommandLine -match 'installer\.nsi') -or
  ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'tauri|build-pc') -or
  ($_.ExecutablePath -like 'D:\agent\zitona\src-tauri\target\*')
} | ForEach-Object { taskkill /PID $_.ProcessId /T /F }

# 2. Remove stale lock + partial bundler staging
Remove-Item -Force src-tauri\target\.build-guard.json -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force src-tauri\target\release\nsis, src-tauri\target\release\wix -ErrorAction SilentlyContinue

# 3. Rebuild (NSIS default)
npm run build
```

Other checks: `cargo --version` must work (wrappers add `%USERPROFILE%\.cargo\bin`), `rustup show` must report `stable-x86_64-pc-windows-msvc`, and the sidecar `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe` must exist. See `README.md` («بناء حزمة تثبيت Windows») and `docs/SECURITY.md` (build safeguards) for the same notes; the historical archive is at `docs/archive/projectTasks.md`.

### Accounting & Data Integrity

1. Do not include demo data in the production database.
2. Never use hardcoded numbers instead of real calculations from the database.
3. Every transaction must automatically generate balanced journal entries (Total Debits = Total Credits); never allow unbalanced entries.
4. Use database transactions and foreign keys, constraints, indexes, and timestamps to protect integrity.
5. Editing a transaction must not create duplicate journal entries; editing or voiding must correctly reverse/update its accounting effects.
6. Prevent deletion of transactions linked to accounting entries without proper accounting treatment.
7. Dashboard figures and reports must always be calculated from the same underlying SQLite database.
8. Purchases-based inventory only: purchases increase inventory, and remaining inventory must be accounted for when computing Cost of Goods Sold and profit. Manual COGS consumption entries are supported. There is no production or recipe-based inventory consumption tracking, so COGS (501) depends on manual entries and may be incomplete. Clearly communicate the resulting limits on profit accuracy.
9. Classify transactions by accounting nature: loans and repayable funding are liabilities (never sales revenue or profit); non-repayable support is not a loan; owner and family withdrawals are drawings/distributions, not operating expenses; recoverable advances to family members are Accounts Receivable.
10. Backup and restore: manual create/restore (create backup, choose destination, validate database integrity before restoring) **plus** one scheduled daily automatic backup at 13:00 to `C:\Backup` — see "Scheduled Daily Automatic Backup" below. No cloud backups. This supersedes the earlier "manual only, no automatic backups" decision recorded in the historical archive; current requirements are in `docs/SPEC.md` §9.

### Report Enhancements (Previously Deferred — Now Current Requirements)

The four items originally listed as deferred are now implemented and part of current requirements (`docs/SPEC.md` §5.14.1; dated record in `docs/CHANGELOG.md`). Do not treat them as future work:

1. **COGS-aware Profit & Loss:** Manual COGS consumption entries are supported (`create_cogs_entry`), and Cost of Goods Sold (501) is included in `profit_and_loss` and `financial_position`. There is no production or recipe-based inventory consumption tracking, so COGS (501) depends on manual entries and may be incomplete.
2. **Sales Breakdown Report:** `sales_breakdown` exists in `REPORT_LIST` with CSV and print support. It currently lists individual sales; see `docs/TASKS.md` for the flagged discrepancy about sales-by-item/`product_name` grouping.
3. **Creditor Statement as a First-Class Report:** `creditor_statement` is exposed in Reports with date filters, print, and CSV export.
4. **Supplier Purchases Summary:** `supplier_purchases` aggregates purchases by supplier alongside `inventory_purchases`.

### Scheduled Daily Automatic Backup (Approved 2026-12-30)

Current authoritative requirements are in `docs/SPEC.md` §9.1 (historical copy in `docs/archive/projectTasks.md`). Goal: automatically save a consistent copy of the live SQLite database every day at 13:00 into `C:\Backup` (create the folder if it does not exist), in addition to the existing manual backup. Fully offline and local: no cloud backups, no network access.

Approved decisions:

- Schedule: daily at 13:00.
- Destination: `C:\Backup\`.
- Retention: keep the last 30 days of automatic backups; manual backups are never deleted automatically.
- Trigger: Windows Task Scheduler (even if the application is closed), plus an in-app catch-up on startup if the scheduled backup was missed.

Requirements:

1. Reuse the existing backup engine — `create_backup` / `createBackup()` (`VACUUM INTO`) in `src-core/services/backup.js`, exposed in `src-core/index.js`. Do not duplicate backup logic in Rust, Vue, or the scheduler script; the scheduled job runs `node src-core/auto-backup.mjs`, which invokes the core `run_scheduled_backup` command built on `createBackup()`.
2. Automatic backup files use the distinct pattern `zaytouna-backup-auto-YYYY-MM-DD-HHMMSS.sqlite`. Never overwrite an existing backup file or the live database file.
3. Validate every automatic backup after creation with the existing validation (`validate_backup`: `integrity_check` must be `ok`, required tables must exist, all journal entries balanced). Count the backup as successful only if validation passes; on failure, delete the partial file and record an Arabic error/status.
4. Register a Windows Task Scheduler job that runs the backup daily at 13:00 (when the user is signed in) even if the application is closed. The Settings toggle enables/disables automatic backup by registering/removing this job with fixed arguments (no shell injection). If registration fails, show an Arabic error in Settings; manual backup must keep working.
5. Catch-up: on application startup, if 13:00 has passed and no valid automatic backup exists for today, create one. Repeated launches on the same day create at most one automatic backup for that day's scheduled slot.
6. Retention pruning: after a successful validated automatic backup, delete only files matching `zaytouna-backup-auto-*.sqlite` in `C:\Backup` older than 30 days. Never delete manual backups, the live database, or unrelated files.
7. Settings UI (Arabic, RTL): enable/disable automatic backup, show the folder (`C:\Backup`), the scheduled time (13:00), and the result of the last automatic backup (date/time, file path, success or Arabic error message). Manual Create Backup / Restore behavior is unchanged.
8. Persist the automatic-backup settings and last status in the SQLite `settings` table (enabled flag, scheduled time, folder, last automatic backup time/path/status). Do not use LocalStorage. Operation remains fully offline.
9. Failure handling: folder-creation, disk, permission, or database errors must not crash the application or corrupt the live database. Record the Arabic error and surface it the next time Settings is opened (or as an app notification).

Acceptance tests are listed in `docs/SPEC.md` §9.1 (scheduled-job smoke test, PC-on/app-closed run, missed-day catch-up exactly once, 30-day pruning that only deletes old automatic files, validation-failure handling, disable removes the job while manual backup/restore still work). Existing manual backup/restore flows and `npm test` must still pass; automated tests for the automatic filename pattern, the catch-up decision, and retention pruning belong in the core layer, independent of the UI.

### Before Starting Work — Current Documentation

The original “Immediate Task (Before Any Coding)” architecture prompt is historical and preserved only in `docs/archive/projectTasks.md`. Before any new work, use the current documents:

1. `docs/SPEC.md` — requirements, approved decisions, architecture, accounting rules, acceptance criteria.
2. `docs/TASKS.md` — open tasks, pending approvals, unanswered questions, and flagged code/requirements discrepancies.
3. `docs/SECURITY.md` — threat model, security decisions, known risks and limitations.
4. `docs/CHANGELOG.md` — approved work by date.
5. `docs/archive/projectTasks.md` — unchanged historical original, not authoritative.

**Final Objective:** Build a real, locally operated, fully Arabic RTL accounting system for Al-Zaytouna Pastries that is easy to use for a solo business owner and accurately records money, sales, purchases, expenses, withdrawals, debts, and profits.

---

### Local JWT Authentication & Role-Based Authorization

`docs/SPEC.md` §5.15 and `docs/SECURITY.md` contain the authoritative requirements and security decisions for local multi-user JWT authentication. This feature is implemented in the desktop app; maintain the role matrix, Arabic RTL requirements, token/session rules, safe database migrations, and tests.

Key constraints for the next agent:

- This is an offline Windows desktop application, not a hosted login/API. Do not add a network identity provider or external service.
- The selected roles are `المالك`, `المحاسب`, and `مستخدم للقراءة`; enforce permissions in `src-core` for every command. Frontend guards only improve usability.
- First run creates an initial owner without default credentials. Passwords are salted and strongly hashed. Access JWTs last 15 minutes; refresh tokens last 30 days, are stored only as hashes, rotate on refresh, and are revoked on logout.
- Login locks for 15 minutes after 5 consecutive failed attempts. Use Arabic, non-enumerating errors.
- Never store credentials in LocalStorage, plaintext SQLite fields, logs, or audit metadata. Keep access tokens in memory and use Windows-protected storage for persistent secrets; do not hardcode a signing key.
- Add a dedicated `auth_audit_log`; keep it separate from `process_log` and financial reporting. Never log passwords, tokens, or raw request payloads.
- Security audit UI (`UsersView.vue`, «سجل الأمان») shows the acting **username** per row (joined from `users`, falling back to sanitized metadata username for failed logins) and has an owner-only, confirmed «مسح السجل» button backed by `clear_auth_audit`. Clearing deletes `auth_audit_log` rows only; the clear success is logged in `process_log` and never touches accounting data.
- Preserve the local-desktop threat boundary: JWT authorization does not encrypt SQLite or defend against direct database/file access or a Windows administrator. Do not claim otherwise.
- Windows desktop uses DPAPI for the signing key and persisted refresh token. The dev bridge is memory-only and its ephemeral key changes on restart.
- Preserve scheduled backups without interactive login only through the dedicated `executeScheduledBackup` command path. Never add a generic auth bypass or trust a client-provided “system” flag; document that the same Windows user can execute the local script.
- Keep desktop secret/session stores behind replaceable interfaces. Web hosting and shared-data synchronization are separate future tasks requiring a trusted backend and central data architecture.
- Migrate existing databases safely, invalidate sessions after backup restore, run the auth tests and complete `npm test` suite, and report files/results for future changes. Windows-native DPAPI code must be validated in a Windows Tauri build before release.

### Recent Completed Data/UI Refinements (2026-12-31)

- **Sales optional product name:** `sales.product_name TEXT NOT NULL DEFAULT ''` with an additive `ALTER TABLE` migration in `src-core/db/connection.js` for existing databases. `src-core/services/sales.js` accepts/stores/normalizes `product_name` (or `productName`) as descriptive data only — never affects journal entries, totals, or reports. `SalesView.vue` shows an optional «اسم المنتج (اختياري)» input, an «اسم المنتج» table column with chip styling, and a subtle «بدون اسم» badge when empty.
- **Security audit clarity:** `listAuthAudit` exposes `username`/`display_name` (with metadata fallback for failed logins), and the UI table includes a «المستخدم» column. `clear_auth_audit` is owner-only and transactional, clears `auth_audit_log` only, returns `{ deleted }`, and records its success in `process_log`.
- **Verification baseline at time of that update:** `npm test` passed 95/95; Vite build and Tauri Windows MSI/NSIS builds succeeded. Current verification baseline is recorded in `docs/CHANGELOG.md`. Keep `docs/SPEC.md`, `docs/TASKS.md`, `docs/SECURITY.md`, `docs/CHANGELOG.md`, `README.md`, and this file synchronized when these behaviors change.

### Annual Financial Reporting Package (Completed 2027-01-01)

- Implemented in six phases (foundation, statements, financial control, ratios/checklist/anomaly, performance analyses, UI/export/print). The Reports page now has two tabs: periodic reports (unchanged) and the annual package (landing `annual_summary` + 19 detailed fiscal-year reports).
- Core lives in `src-core/services/annual-reports.js` (registry, dispatcher, package) and `src-core/services/annual/*` (context, profit-and-loss, financial-position, trial-balance, cash-flow, inventory, receivables, payables, cash-reconciliation, anomaly, checklist, ratios, performance, summary). Commands `get_annual_report_list`, `get_annual_report`, `get_annual_package` are read-only and available to all authenticated roles (registered in `src-core/auth/permissions.js`). No schema migration was added.
- Accounting rules preserved: gross profit = 401 − 501 only; 402 shown separately below gross profit; P&L excludes `year_end_close`; annual cash flow excludes `cash_session` from actual flows and presents reconciliation adjustments separately, with a physical-count/derived-cash bridge (derived closes never treated as counted); inventory valuation is historical book value from movements and never physical verification; receivables separate ledger control, credit-sales records, and dated recoverable advances with the mandatory Arabic disclosure; payables use dated payments up to year-end, not current remaining balances; closing checklist/anomaly warnings never add closing blockers.
- Ratios return formula, sources, result or «غير متاح» with reason, Arabic explanation and data-quality warning. Sales growth requires comparable closed/full years; margins/withdrawals/turnover guard missing 501 and zero/negative bases; current ratio and official average daily sales are always unavailable (missing classification/operating-days record), while the auxiliary per-recorded-sale-day proxy is separate and never substituted.
- UI: `AnnualReportsView.vue` (fiscal-year selector, report chips/cards, KPI tiles, warning panel, section tables, simple bar charts, ratio cards, auxiliary proxy, CSV export with BOM, print report/package), tabs in `ReportsView.vue`, checklist summary/detail in `FiscalYearsView.vue` review modal, styles in `src/style.css`, Arabic strings in `src/i18n/ar.js`. CSV logic: `buildAnnualReportCsv` / `formatAnnualCell` in `src/utils/reportUtils.js`; `downloadCsv` avoids double BOM.
- Tests: `tests/annual-foundation.test.mjs`, `annual-statements.test.mjs`, `annual-control.test.mjs`, `annual-ratios.test.mjs`, `annual-performance.test.mjs`, `annual-package.test.mjs`. Full suite passed 134/134 at that update and `npm run build:web` succeeded. Keep reporting rules, warnings, Arabic UI, and the no-new-blockers condition synchronized with `docs/SPEC.md` §5.14, `docs/CHANGELOG.md`, and README for future changes.

### Pricing Analysis — تحليل التسعير (Completed 2027-01-01)

- Standalone analysis-only feature: sidebar «تحليل التسعير», `src/views/PricingView.vue`, pure live-preview helper `src/utils/pricing.js`, isolated core service `src-core/services/pricing.js`, and new table `pricing_analyses` appended to `src-core/db/schema.sql` (`CREATE TABLE IF NOT EXISTS`); no existing table/service/report changed.
- Commands `list_pricing_analyses`, `create_pricing_analysis`, `update_pricing_analysis`, `delete_pricing_analysis` are additive; owner/accountant can write, read-only can view only. Saving/deleting analyses has no journal, inventory, cash, or report side effects.
- Percentage = (material cost ÷ selling price) × 100 with exact integer boundaries: green < 28%, yellow 28%–35% inclusive, red > 35%. Amounts stored as agorot; derived values are not stored.
- Material cost input accepts up to 5 decimals only (e.g. `0.00001`, `0.2`), stored exactly as integer units of 1/100000 NIS in `pricing_analyses.material_cost_units` with a safe additive migration for older rows; selling price stays at 2 decimals.
- Ingredient breakdown: form accepts multiple ingredient rows (name, optional quantity/unit e.g. «1 غرام», line cost) summed server-side into the estimated material cost; saved in `pricing_analyses.ingredients_json` (safe additive migration, legacy rows `[]`) and shown in the saved table.
- Saved analyses are editable via `update_pricing_analysis` (product, price, ingredients) with form prefill and cancel; owner/accountant only, read-only denied.
- Recipe costing upgrade: ingredients store quantity (3 decimals) + unit + unit price (5 decimals) + price unit, with same-family unit conversion (غرام/كغ/مل/لتر/قطعة/وحدة); added additive columns `batch_yield`, `packaging_cost_units`, `target_percentage_bp` (defaults 1 / 0 / 3000) and derived metrics (per-piece material/packaging/total cost, profit, margin, batch profit, suggested selling price). Primary percentage/color still uses per-piece material cost ÷ selling price with exact 28%/35% boundaries.
- Tests: `tests/pricing.test.mjs` (11/11 at that update); full suite passed 145/145; `npm run build:web` succeeded. Keep decisions synchronized with `docs/SPEC.md` §5.12, `docs/CHANGELOG.md`, and README.

### Salaries Expense Category (Completed 2027-01-01)

- Added expense category `salaries` («الرواتب والأجور») mapped to existing account **502 Wages** in `EXPENSE_CATEGORY_ACCOUNT` / `EXPENSE_CATEGORY_AR` and `ar.expenseCategories`; dropdown uses the i18n map automatically.
- `expenses.category` CHECK includes `'salaries'`; `migrateExpensesCategorySalaries` in `connection.js` rebuilds legacy `expenses` tables transactionally preserving rows/index.
- Cash salary posts Dr 502 / Cr 101; credit salary uses accrued expense 2011 and standard linked liability; reports/P&L unchanged (502 already included).
- Tests: `tests/transactions.test.mjs` 11/11 (12 categories + legacy migration); full suite passes **146/146**; `npm run build:web` succeeds.

### Fixed Assets & Owner Capital — الأصول ورأس المال (Completed 2027-01-01)

- New sidebar page «الأصول ورأس المال» (`src/views/AssetsCapitalView.vue`, nav key `assetsCapital` inserted after liabilities to preserve hard-coded nav indices) with two tabs. Before this, account 105 Equipment existed in the chart/reports but nothing posted to it (purchases forced 104, expenses forced expense accounts); cash capital existed only buried in Funding as `owner_capital`.
- Assets tab: `src-core/services/assets.js` + additive `fixed_assets` table (`CREATE TABLE IF NOT EXISTS` in `schema.sql`); acquisition types post Dr 105 / Cr 101 (cash), Dr 105 / Cr 201 + linked supplier liability (credit), Dr 105 / Cr 301 (owner in-kind contribution, no cash). Transactional create/update (void + repost)/void with `assertDateEditable`, reference type `asset`, commands `list_assets`/`create_asset`/`update_asset`/`void_asset`/`assets_summary`.
- Capital tab: dedicated cash-contribution form delegating unchanged to `create_funding` (`owner_capital` → Dr 101 / Cr 301); cards show cash contributions, in-kind total, and the 301 ledger balance. Opening capital = contribution dated the accounting start date.
- Permissions: owner/accountant write assets + capital; read-only can view the asset register only (`list_assets`/`assets_summary` in READ_ONLY set; capital tab hidden because `list_funding` stays accountant/owner).
- Reports unchanged: 105 flows into Financial Position/trial balance; annual cash flow already classifies 105 cash purchases as investing (`investing_assets`); in-kind/credit are non-cash and excluded. No depreciation/disposal/opening-balance-sheet in this version.
- Tests: `tests/assets-capital.test.mjs` 12/12 (migration, three journals, linked liability, edit/void, closed period, cash-flow classification, permissions); full suite passed 158/158 at that update; `npm run build:web` succeeded. Full current spec is in `docs/SPEC.md` §5.11.
