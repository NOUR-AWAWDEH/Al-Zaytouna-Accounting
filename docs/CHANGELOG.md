# Al-Zaytouna Accounting System — Changelog of Approved Work

This document records approved work by date. Per the documentation agreement, dated entries are labeled **approved** (not “completed”) using the recorded approval date; tasks without a separate completion date use their recorded approval date. Current requirements and full behavioral acceptance criteria live in [`SPEC.md`](SPEC.md); security decisions and risks live in [`SECURITY.md`](SECURITY.md); pending matters live in [`TASKS.md`](TASKS.md).

The original file with its detailed task history is preserved unchanged at [`archive/projectTasks.md`](archive/projectTasks.md).

**Current verification baseline:** `npm test` passes **189/189 tests across 39 suites** after the 2027-01-02 user deletion addition. Earlier checkpoints: 187/187 after the periodic P&L alignment follow-up, and 186/186 for the documentation-only refactor.

---

## 2027-01-02 — approved

### Security Hardening After Code Audit

- **Fix 1 — Git/`Backup` containment:** removed `git add -A` from `scripts/commit-build.mjs`; build snapshots commit only files already explicitly staged and refuse to commit when blocked paths are staged (`Backup`, backups, `*.sqlite*`, `*.db`, `*.bak`, `*.dpapi`, `auth-secrets*`, `.env*` except example, `node_modules/`, `dist/`, `src-tauri/target/`). Expanded `.gitignore`; `Backup` removed from current tree at `c3edf7f`. History still contains blob `f13e8ee`; rewrite/force-push remains pending explicit owner approval (see `TASKS.md`).
- **Fix 2 — Dev bridge security:** per-run secret required on all data endpoints, constant-time comparison, CORS restricted to the Vite localhost/127.0.0.1 origins, `/health` returns only `{ok:true}`, Vite proxies inject the secret server-side; direct bridge calls without the secret fail closed.
- **Duplicate-request prevention (idempotency):** new `idempotency_keys` table and `src-core/services/idempotency.js`; covered money/stock creation commands check/record keys inside existing transactions; frontend uses `createFormIntent()` per user intent; conflict error `IDEMPOTENCY_KEY_CONFLICT`.
- **Owner-only combined cash close:** client `allow_skipped_days` boolean ignored; dispatcher passes authenticated actor; only owner can close over skipped days (`COMBINED_CLOSE_OWNER_ONLY`); UI blocks non-owner combined closes.
- **Dev-bridge first-owner block:** `auth_create_initial_owner` rejected over HTTP with `403 DEV_BRIDGE_SETUP_FORBIDDEN`; packaged core/Tauri path unchanged.
- Verification recorded at the time: test suites for commit-build, dev-bridge security, idempotency, frontend idempotency, cash-combined-owner pass; full suite 176/176. Later security commits are on `main`/`origin/main`; no history rewrite was executed.

### Money-Change Audit, CSV/CSP, Error Messages and Input Limits

- **Money-change audit trail:** append-only `money_audit_log` table with actor snapshots and `BEFORE UPDATE`/`BEFORE DELETE` triggers (`MONEY_AUDIT_APPEND_ONLY`); `src-core/services/money-audit.js`; dispatcher records successful financial/stock mutations with authenticated actor; owner-only `list_money_audit`; read-only owner UI in Settings; no clear/edit API.
- **CSV formula injection guard:** string cells starting with `=`, `+`, `-`, `@`, tab, or CR are prefixed with `'`; numeric negatives unchanged.
- **CSP:** restrictive production CSP and separate dev CSP in `src-tauri/tauri.conf.json`.
- **Error hardening:** Arabic `AppError` codes (`INVALID_DATE_PRESET`, `UNKNOWN_REPORT`), generic dispatcher `INTERNAL_ERROR`, generic CLI `BAD_REQUEST`, no raw technical messages appended, annual-report unknown keys not echoed.
- **Input limits:** shared `MAX_TEXT_LENGTH = 500` (`TEXT_TOO_LONG`), `MAX_LIST_ITEMS = 200` (`TOO_MANY_ITEMS`), 200 KB dispatcher JSON limit (`PAYLOAD_TOO_LARGE`), 1 MB CLI stdin limit, command lookup/echo hardening.
- Verification recorded at the time: new security-hardening tests; full suite 180/180 (39 suites); `npm run build:web` success; `npm audit` reported 0 vulnerabilities; `cargo audit` could not run because it was not installed.

### Transactional Money Audit, Full Audit Coverage and Frontend CSV Guard

- `withTransaction` now supports nested savepoints; dispatcher wraps each money/stock handler and `money_audit_log` insert in one outer transaction. If audit insert fails, the change rolls back and the command returns Arabic `MONEY_AUDIT_FAILED`. `restore_backup` appends its audit row to the freshly restored database after restore.
- Idempotent retries skip a second audit row.
- Frontend `csvEscape` applies the same formula guard to `buildReportCsv` and `buildAnnualReportCsv`, preserving negative numeric strings.
- Verification recorded at the time: rollback/coverage/retry tests; full suite 183/183 (39 suites); build web success.

### Login Hardening, Backup Folder ACLs and Release-Artifact Checks

- **Stronger password hashing:** scrypt v2 (`N=2^17`, `r=8`, `p=1`, 128 MiB, 16-byte salt, 64-byte hash) with `users.password_version`; legacy v1 hashes verify and upgrade transparently on successful login.
- **Anti-enumeration login:** all credential failures return identical `INVALID_CREDENTIALS` Arabic message; dummy scrypt work for unknown/inactive/malformed; locked accounts verify password before generic error.
- **Backup folder ACLs:** Windows auto-backup folder permissions hardened to current user SID, `SYSTEM`, and `Administrators` before scheduled backup creation; applied to `C:\Backup` and existing automatic backup files at audit time.
- **Bundled Node runtime check:** sidecar Node `v26.15.1` Authenticode-signed by OpenJS Foundation; SHA-256 verified against installed Node and official zip/checksum at audit time.
- **Installer signing check:** NSIS setup, MSI, and app exe are not digitally signed; code-signing configuration absent. Pending certificate/Tauri signing (see `TASKS.md`).
- Verification recorded at the time: auth v2/legacy/anti-enumeration tests; backup ACL test; full suite 186/186 (39 suites).

### Periodic P&L Gross-Profit Alignment (follow-up; approved 2027-01-02)

- Periodic `profit_and_loss` now uses the annual method: gross profit = sales revenue **401 − COGS 501 only**; account **402** (non-repayable support & other income) is shown separately below gross profit and added only after operating result; operating expenses 502–514 excluding 501 stay separate; 501 COGS row and note remain; `year_end_close` remains excluded.
- Net profit is unchanged mathematically and now verified equal to `annual_profit_and_loss` for the same period; totals expose `sales_revenue`, `other_income`, `operating_expenses`, and `operating_result` alongside existing `revenue`, `cogs`, `gross_profit`, `expenses`, and `net`.
- Verification recorded at the time: new regression test in `tests/reports-enhancements.test.mjs`; full suite **187/187** across 39 suites.

### Sidebar Navigation — Withdrawals under Daily Operations (approved 2027-01-02)

- Moved **السحوبات** (Withdrawals) from the **التمويل والديون والأصول** group to the **العمليات اليومية** group in `src/i18n/ar.js` (`ar.nav` index order unchanged; presentational `group` only). Sidebar order within daily operations: المبيعات، المشتريات، الهالك والفاقد، المصروفات، السحوبات.
- Updated `docs/SPEC.md` §10.1 and `README.md` to match.

### Sidebar Navigation — Tools Group (approved 2027-01-02)

- Added **الأدوات** (`tools`) group to `ar.navGroups` (between التقارير والحسابات and النظام) and moved **تحليل التسعير** (Pricing Analysis) into it from **التقارير والحسابات** (`ar.nav` index order unchanged; presentational `group` only).
- Updated `docs/SPEC.md` §10.1 and `README.md` to match (7 groups, 16 pages).

### User Deletion in User Management (approved 2027-01-02)

- Added owner-only `delete_user` command (`{ user_id }` → `{ deleted: true, id }`): hard-deletes the user row, refuses self-deletion (`SELF_DELETE_FORBIDDEN`) and deleting the last active owner (`LAST_ACTIVE_OWNER`), and rejects non-owners with `PERMISSION_DENIED`.
- Refresh tokens are removed by `ON DELETE CASCADE`; existing access tokens fail because the user no longer exists. Security audit rows keep actor snapshots via `metadata_json` fallback and newly recorded actor snapshots; money audit rows keep all snapshot fields when `actor_user_id` becomes `NULL`. `trg_money_audit_no_update` now permits only that FK nullification (unchanged columns) and still rejects all other UPDATEs/DELETEs with `MONEY_AUDIT_APPEND_ONLY`; legacy databases migrate on open.
- `UsersView.vue` adds a confirmed **حذف** action (disabled for the current user), Arabic messages, a `user_deleted` audit event, and `tests/auth.test.mjs` coverage for deletion, revoked access, preserved audit history, and guards.
- Verification recorded at the time: full suite **189/189** across 39 suites; Security/money-audit trail tests did not regress (`MONEY_AUDIT_APPEND_ONLY` still blocks content edits/deletes).

---

## 2027-01-01 — approved

### Fiscal Year-End Closing

- Owner-only manual annual closing with dedicated Arabic `السنوات المالية` page, review screen, blockers, proposed closing journal, final confirmation, and derived opening balances.
- One balanced closing entry per year (unique `year_end_close`, `reference_id = year`) closes revenue 401/402 and expenses 501–514 into **303 – أرباح سنوات سابقة (Retained Earnings)**; zero-activity years close without synthetic journal.
- Balance-sheet accounts and drawings stay open/cumulative; fiscal-year lock in `fiscal_years` rejects edits to closed years with `FISCAL_YEAR_CLOSED`; unclosed cash days block closing with `UNCLOSED_CASH_DAYS`; narrow exception allows `year_end_close` on year-end date.
- P&L is period/fiscal-year bound and excludes `year_end_close`; Financial Position includes 303; reports support fiscal-year selection; dashboard warns when prior year is eligible for closing.
- Commands `list_fiscal_years`, `get_fiscal_year_close_preview`, `close_fiscal_year`, `get_fiscal_year_opening_balances`; owner-only close; security/process audit logged.
- Verification recorded at the time: `tests/fiscal-years.test.mjs` 10 scenarios; full suite 105/105; build web success.

### Annual Financial Reporting Package

- Added annual Reports tab with landing `annual_summary` and 19 detailed fiscal-year reports (financial statements, business performance, financial control, ratios), keeping the 17-report periodic tab.
- Corrected P&L: gross profit = 401 − 501 only, 402 separate below; annual cash flow separates actual flows from `cash_session` reconciliation adjustments with physical/derived bridge; year-end inventory is movement-based book value (not physical); AR separates ledger control, credit-sales records, dated recoverable advances with mandatory Arabic disclosure; AP uses dated payments up to year-end; checklist/anomaly warnings add no new closing blockers.
- Eight annual ratios with formula, sources, result or «غير متاح», Arabic explanation/warning; guards for missing COGS/comparative years; current ratio and official average daily sales unavailable; separate auxiliary per-recorded-sale-day proxy.
- Core in `src-core/services/annual-reports.js` and `src-core/services/annual/*`; UI `AnnualReportsView.vue`, integration in `ReportsView.vue` and `FiscalYearsView.vue`; CSV with BOM/Arabic headers/warnings; no schema migration.
- Verification recorded at the time: 29 new annual tests; full suite 134/134; build web and Windows NSIS build success.

### Pricing Analysis — «تحليل التسعير»

- Standalone analysis-only pricing calculator page; product name, proposed selling price, material cost, live percentage/color result, saved scenarios table with delete confirmation.
- Formula `(materialCost ÷ sellingPrice) × 100`; exact integer thresholds: green < 28%, yellow 28%–35% inclusive, red > 35%.
- New `pricing_analyses` table; commands `list_pricing_analyses`, `create_pricing_analysis`, `delete_pricing_analysis`; owner/accountant write, read-only view; no accounting/journal/inventory/cash side effects.
- Later same-day additions recorded below: high-precision material cost, ingredient breakdown, edit saved analyses, recipe costing upgrade.

### Pricing Analysis — Recipe Costing Upgrade

- Ingredient rows with quantity (up to 3 decimals), unit (`غرام`/`كغ`/`مل`/`لتر`/`قطعة`/`وحدة`), unit price (up to 5 decimals), price unit; same-family conversion (e.g., `200 غرام × 5₪/كغ = 1₪`); mismatched families rejected.
- Batch yield, packaging cost per piece, target material percentage (default 30%, rounded suggested price), profit/margin/cost summary cards; percentage/color uses per-piece material cost ÷ selling price with exact 28%/35% boundaries.
- Additive columns `batch_yield`, `packaging_cost_units`, `target_percentage_bp`, `material_cost_units`, `ingredients_json` with safe migrations; `update_pricing_analysis`; Arabic validation errors (`INVALID_BATCH_YIELD`, `INVALID_PACKAGING_COST`, `INVALID_TARGET_PERCENTAGE`, `INVALID_INGREDIENT`).
- Verification recorded at the time: `tests/pricing.test.mjs` 11/11; full suite 145/145; build web success.

### Salaries Expense Category

- Added `salaries` category «الرواتب والأجور» mapped to **502 – الأجور (Wages)** in accounts/i18n and `expenses.category` CHECK with transactional rebuild migration.
- Cash salary posts Dr 502 / Cr 101; credit salary posts Dr 502 / Cr accrued expense 2011 with linked liability; 502 appears in P&L/reports.
- Verification recorded at the time: `tests/transactions.test.mjs` 11/11 (12 categories + legacy migration); full suite 146/146; build web success.

### Fixed Assets and Owner Capital — «الأصول ورأس المال»

- New Arabic RTL page with two tabs: fixed assets register and owner capital.
- Asset acquisition types: cash purchase Dr 105 / Cr 101; credit purchase Dr 105 / Cr 201 + linked supplier liability; owner in-kind contribution Dr 105 / Cr 301 (no cash, never profit/sales).
- Capital tab delegates to existing funding engine (`owner_capital` → Dr 101 / Cr 301); no depreciation, disposal, or full opening balance sheet in this version.
- Additive `fixed_assets` table; `src-core/services/assets.js`; commands `list_assets`, `create_asset`, `update_asset`, `void_asset`, `assets_summary`; reference type `asset`; owner/accountant write, read-only register view; editing voids/reposts once; 105 flows into Financial Position/trial balance/cash flow investing.
- Verification recorded at the time: `tests/assets-capital.test.mjs` 12/12; full suite 158/158; build web success; PC build not re-run for that change.

### Organized Sidebar Navigation

- Replaced flat 16-page sidebar with 6 Arabic workflow groups rendered as accordion dropdowns: الرئيسية، العمليات اليومية، التمويل والديون والأصول، النقدية والإقفالات، التقارير والحسابات، النظام.
- Accordion toggles with `aria-expanded`/`aria-controls`, one section open at a time, active section auto-opens, active dot when collapsed, role filtering unchanged.
- Added `navGroups` and per-item `group` in `ar.js` without changing `nav` order; fixed users icon; added chevron/users icons and `pricing-`/nav styles; no backend/permission/accounting changes.
- Verification recorded at the time: 16 keys each in exactly one group preserving order; accordion verified; full suite 158/158; build web success.

---

## 2026-12-31 — approved

### Forgotten Daily Cash Close — Detection, Warning and Late Closing

- Core detection of unclosed cash days (`getUnclosedCashDays`/`getCashStatus`) with `earliest_unclosed_date`, `unclosed_count`, `unclosed_days`; credit-only/empty days never flagged; `getCashPreview` returns `skipped_unclosed_days`.
- Closing methods `actual`, `derived`, `combined`; next-day opening equals previous closing; derived closes store `NULL` counted balance and status `derived_unverified`; negative derivations rejected; notes required for derived.
- Safe rebuild migration for `cash_sessions` adding closing method/status/source/late fields and preserving legacy rows as counted closes.
- Dashboard banner and startup notice; Cash page opens earliest unclosed date; Arabic method/status labels; later owner-only combined close refinement recorded 2027-01-02.
- Verification recorded at the time: `tests/cash-closing-missed-days.test.mjs` scenarios; legacy migration; full suite passed.

### Process and Error Log

- Local `process_log` table and `src-core/services/log.js`; `executeCommand` logs every failed command (level `error`, code, Arabic message) and audited successes (`info`: backup create/restore/scheduled, auto-backup setting, clear log); no raw payloads; best-effort logging.
- Commands `list_process_log`, `get_process_log`, `clear_process_log`; owner-only clear with confirmation; Settings UI card with filter/refresh/badges/columns; not a financial report; no accounting effects.
- Verification recorded at the time: `tests/process-log.test.mjs` passes.

### Local JWT Authentication and Role-Based Authorization

- Local multi-user sign-in with Arabic roles `المالك`, `المحاسب`, `مستخدم للقراءة`; first-run owner setup with no default credentials; use blocked before setup/login.
- Access JWT 15 minutes; refresh token 30 days, hashed, rotated, reuse detection revokes token family; logout/session revocation; password change requires current password; account locks 15 minutes after 5 failed attempts.
- Centralized permission catalog in core, fail-closed for commands without permissions; UI guards are usability only; denied commands perform no business writes; last active owner protected.
- Audit log `auth_audit_log` separate from `process_log`; no secrets/tokens/payloads; backup restore forces re-authentication; scheduled backup uses dedicated `executeScheduledBackup` path only; DPAPI-protected signing key/refresh token in Windows desktop; ephemeral dev bridge.
- Schema migrations `users`, `refresh_tokens`, `auth_audit_log`; suggested architecture adapted to existing repo layout (`src/auth/state.js`, `src/auth/sessionStore.js`, `src-core/auth/key-provider.js`, `src-core/services/auth.js`).
- Verification recorded at the time: auth test suites covering setup/login/refresh/lockout/permissions/audit/migration; full suite passed.

### Sales Product Name, Security Audit Clarity and UI Polish

- Optional `sales.product_name TEXT NOT NULL DEFAULT ''` with additive migration; validation/normalization; edit preserves when omitted; descriptive only, never affects journals/totals/reports; optional field and new table column/chip/«بدون اسم» UI.
- `listAuthAudit` exposes `username`/`display_name` (fallback sanitized metadata username); «المستخدم» column; owner-only transactional `clear_auth_audit` (`OWNER_ONLY`, `{ deleted }`) logged as process-log success; confirmed «مسح السجل» button disabled when empty.
- Verification recorded at the time: new tests; `npm test` 95/95; `npm run build` and Windows Tauri MSI+NSIS builds succeeded; README/agent.md updated.

### Windows PC Build File-Lock Failure (`os error 32`) — Prevention and Recovery

- Root causes recorded: concurrent builds on same target/NSIS staging folder, raw `tauri build` building MSI+NSIS with slow WebView2 download, or target app instance locking exe; fresh shells missing cargo/rustc PATH.
- Added `scripts/lib/build-guard.mjs` invoked by `scripts/build-pc.mjs` and `scripts/tauri.mjs build`: stops verified previous build tree, kills stray makensis/project Tauri CLI, closes target app instances, deletes partial NSIS/WIX staging, takes lock, respects `AZ_BUILD_GUARD_ACTIVE=1`; build-pc auto-retries up to 4 times if blocked by target app.
- `scripts/tauri.mjs build` defaults to `--bundles nsis`; MSI/all opt-in via `build:pc:msi`/`build:pc:all`.
- Verification recorded at the time: `npm run build` produced NSIS installer despite leftover staging/processes; manual recovery notes retained in `SECURITY.md`.

---

## 2026-12-30 — approved

### Scheduled Daily Automatic Backup

- Daily 13:00 backup to `C:\Backup` in addition to manual backup, fully offline/local; Windows Task Scheduler job runs `node src-core/auto-backup.mjs` → `run_scheduled_backup` built on existing `createBackup()`; in-app startup catch-up once per scheduled slot.
- Filename pattern `zaytouna-backup-auto-YYYY-MM-DD-HHMMSS.sqlite`; never overwrite existing/live files; validate after creation (`integrity_check`, required tables, balanced journals); delete partial on failure and record Arabic error/status.
- Retention pruning deletes only auto-named files older than 30 days; manual backups never auto-deleted; settings persisted in SQLite `settings`; Settings Arabic UI toggles job registration/removal with fixed arguments and shows folder/time/last result; failure handling non-crashing.
- Later hardening (2027-01-02) restricts backup folder ACL to current user/SYSTEM/Administrators.
- Verification recorded: auto-backup naming/decision/run/retention/ACL tests; backup settings dispatch tests.

### Wastage Module — Lost Dough and Bad-Quality Bread

- Added module «الهالك والفاقد», account 514, `wastage_entries`/`wastage_entry_lines`, `inventory_movements.movement_type` `'wastage'` + `wastage_entry_id` with safe rebuild migration.
- Two line kinds: inventory-linked costed at weighted average cost (Dr 514 / Cr 104, atomic stock validation) and finished-product quantity/unit with optional reporting-only estimated cost (no journal); categories dough_loss/bad_quality/burnt/spoiled/other; corrections by void-with-reason and re-record.
- Core service commands `create_wastage_entry`, `list_wastage_entries`, `void_wastage_entry`, `wastage_summary`; validation Arabic/atomic including duplicate-line stock merging; void restores inventory/reverses journal; report with journaled vs estimated totals, dashboard today/total/month, inventory/purchases wastage total, Arabic RTL UI.
- Verification recorded: `tests/wastage.test.mjs` all tests; legacy migration; command dispatch; full suite passed.

---

## Earlier delivery (dates not recorded in the original file)

- Foundation and phased delivery of the original six-phase roadmap: project setup (Vue 3 + Vite + Tauri + SQLite), chart of accounts, accounting journal engine, Arabic RTL interface, core transactions (sales, purchases, expenses), financial management (funding/support, withdrawals, liabilities), cash management and reconciliation, reports/dashboard/P&L/financial position, backup/restore and Windows packaging. Later dated entries above record the subsequent approved changes.
- Original roadmap and acceptance details remain in [`archive/projectTasks.md`](archive/projectTasks.md) and current requirements in [`SPEC.md`](SPEC.md).
