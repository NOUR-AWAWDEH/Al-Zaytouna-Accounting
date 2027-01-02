# Al-Zaytouna Accounting System — Security Decisions, Known Risks, and Limitations

This document records security decisions, the local-desktop threat model, known risks, and limitations. Functional authentication requirements are in [`SPEC.md`](SPEC.md) §5.15; pending security approvals and the prepared history-rewrite runbook are in [`TASKS.md`](TASKS.md).

> **Documentation-only note:** this refactor changed documentation only. No application code, security configuration, git history, or remote state was changed.

---

## 1. Threat Model and Trust Boundary

- This is an offline Windows desktop accounting application. It does **not** use a hosted identity provider, external server, network login, cloud service, or browser-based authentication during normal operation.
- Authentication/authorization controls access for users of the application. **JWT is access control, not database encryption.**
- It does **not** encrypt the SQLite database or protect it from a person who has direct filesystem access, Windows administrator access, or the ability to replace/modify the installed application.
- Local desktop secret storage:
  - Windows production uses a **DPAPI-protected** signing key and persisted refresh token through narrowly scoped Tauri/native integration (`src-tauri/src/lib.rs`; file `auth-secrets.dpapi` under the app data directory).
  - The frontend keeps the access token in memory only. Credentials are not stored in LocalStorage/sessionStorage.
  - The development bridge uses an ephemeral in-memory signing key and refresh token; restarting the development bridge signs users out.
- The scheduled backup job is a pre-existing non-interactive operation that must run without interactive login. Its only unauthenticated route is the dedicated `executeScheduledBackup` core entry point used by `src-core/auto-backup.mjs`; ordinary IPC/CLI requests cannot assert this authority. There is no generic authorization bypass or trusted client-supplied “system” flag. Because the job runs as the same Windows user, that user can invoke the same local script; JWT is not protection against the Windows account owner.
- Keep the signer/session stores behind replaceable interfaces. A future web deployment needs a trusted backend; it must not receive the JWT signing key. Use server-side signing-key storage and secure `HttpOnly`, `Secure`, `SameSite` session cookies rather than browser LocalStorage. Decide separately whether “web support” means a browser on the same PC or hosted multi-device use; this local SQLite file is not a shared multi-client database.

---

## 2. Authentication and Session Security Decisions

### 2.1 Users, roles, and first-run setup

- Three Arabic roles: `المالك` (owner), `المحاسب` (accountant), `مستخدم للقراءة` (read-only). Multiple active owners are allowed, but the last active owner can never be deleted, disabled, or demoted.
- First run requires creating an initial owner through a setup flow; there is no built-in/default username or password, and the app cannot be used before setup and login.
- `auth_create_initial_owner` is blocked over the local dev-bridge HTTP channel (`403 DEV_BRIDGE_SETUP_FORBIDDEN`, Arabic desktop-app-only message) even with the bridge secret and allowed origin. First setup happens only through the packaged desktop core/Tauri channel. The core transactional exactly-once guard remains. Residual same-Windows-user race on an unlocked unconfigured PC is a documented local-desktop limitation; shared-PC token variant decision is pending in `TASKS.md`.
- Passwords require current-password verification for change (except a separately designed owner recovery process; no email/cloud recovery). Password change and user deactivation revoke active refresh sessions.
- User deletion is a permanent hard delete of the `users` row, owner-only (`delete_user`), refuses self-deletion and deleting the last active owner, and cascades refresh-token removal. Audit rows are never deleted with the user: foreign keys clear only the user link while actor snapshots preserve the recorded identity.

### 2.2 Password hashing and login hardening

- Built-in `node:crypto` primitives are used; no dependency added for auth. Never hardcode a signing secret or store plaintext passwords, refresh tokens, or signing keys in SQLite.
- Versioned scrypt:
  - v1 (`N=2^14`, `r=8`, `p=1`, maxmem 64 MiB) kept only for verifying legacy hashes and transparently re-hashing to v2 on successful login.
  - v2 (`N=2^17` / 131072, `r=8`, `p=1`, 128 MiB work factor, maxmem 256 MiB, 16-byte random salt, 64-byte hash) used for new/updated passwords and owner creation.
  - `users.password_version` selects parameters.
- Login lockout: 15 minutes after 5 consecutive failed attempts; reset failed-attempt count after successful authentication.
- Anti-enumeration: every credential failure (unknown username, inactive user, wrong password, locked account, malformed input) returns the exact same Arabic `INVALID_CREDENTIALS` message. Unknown/inactive usernames and malformed inputs perform dummy scrypt work; failed verification burns both v2 and v1 work so timing does not reveal username existence or legacy hash presence. Locked accounts verify the supplied password before returning the generic error. `auth.test.mjs` verifies uniform errors/timing and no lock/status leak.

### 2.3 Tokens and sessions

- Access JWT: 15-minute lifetime, signed and validated in core with a fixed algorithm (no algorithm negotiation), issuer/audience checks, expiration checks, and minimal claims (user ID, issue/expiry time, token ID, token type).
- Do not trust role/permission claims from an old token as authoritative; load active user/role or enforce immediate revocation/role-change behavior.
- Refresh token: 30-day lifetime, random/high entropy, stored only as a cryptographic hash (`refresh_tokens.token_hash`), rotated on successful refresh, revocable; reuse of rotated token revokes its session family (`family_id`).
- Logout revokes refresh token; owner session management can revoke a user's sessions; password changes/deactivation revoke active refresh sessions.
- Expired, malformed, tampered, revoked, inactive-user, and insufficient-permission cases return stable error codes with Arabic user-facing messages.
- Restoring a database backup must not leave pre-restore sessions usable: require re-authentication and revoke/invalidate sessions as part of the restore flow or its immediate safe completion step.
- Access tokens remain in frontend memory only; no credentials in LocalStorage/sessionStorage. Dev bridge restart signs users out.

### 2.4 Authorization and permission enforcement

- Centralized explicit permission catalog and command-to-permission mapping in `src-core/auth/permissions.js`; commands without explicit permission fail closed once authentication is enabled. Enforce in shared core command path for dev bridge, Tauri sidecar, and CLI. Denied commands perform no business writes.
- Vue visibility/route guards are usability controls only, never the security boundary.
- Unauthenticated command surface limited to first-run setup state check, creating first owner when no user exists, login, and minimum token refresh/logout operations; validate separately, no generic unauthenticated bypass.
- Owner-only actions (implemented sets in `permissions.js`): settings get/update, add subaccount, backup create/validate/restore/scheduled, auto-backup enable/status, process log list/get/clear, money audit list, user management/list/create/update/delete/sessions, security audit list/clear, fiscal-year close. Asset register/summary and pricing list are view-only for read-only; asset write and funding are accountant/owner. Combined cash close is owner-only in core.
- `tests/auth.test.mjs`, `tests/assets-capital.test.mjs`, `tests/pricing.test.mjs`, `tests/cash-combined-owner.test.mjs`, and `tests/security-hardening-audit-csv-csp.test.mjs` cover permission matrices and denied-write side effects.

### 2.5 Security and operational audit trails

- **`auth_audit_log`** (separate from `process_log`): records login successes/failures, logout, password changes, account lockouts, user/role changes, session revocation, authorization denials, initial owner creation, fiscal-year close, etc., without passwords/hashes/JWTs/refresh tokens/raw payloads/financial payloads. Not a financial report; never affects journals/balances/calculations.
  - `listAuthAudit` joins users to expose `username`/`display_name` with sanitized metadata fallback; UI shows «المستخدم». Actor username/display-name snapshots (`metadata_json.actor_username`/`actor_display_name`) are recorded for user-linked events and backfilled for rows belonging to a user before that user is deleted, so history stays readable after `user_id` becomes `NULL`. Owner-only transactional `clear_auth_audit` deletes only `auth_audit_log` rows, returns `{ deleted }`, and logs the clear success in `process_log` (not in the cleared audit log).
- **`process_log`**: local SQLite table; `executeCommand` logs every failed command at `level='error'` with code and Arabic message, and audited operational successes at `level='info'` (`create_backup`, `restore_backup`, `run_scheduled_backup`, `set_auto_backup_enabled`, `clear_process_log`). Business transactions are not logged on success. Raw command payloads are never logged; only sanitized metadata (error code + message). Logging is best-effort and must never throw, fail a command, or break an accounting transaction. Manual clearing is owner-only with confirmation and only deletes `process_log` rows.
- **`money_audit_log`**: append-only (triggers reject UPDATE/DELETE with `MONEY_AUDIT_APPEND_ONLY`), records actor id/username/display-name/role snapshot, command, reference type/id, status, Arabic summary, whitelisted details JSON after every successful financial/stock mutation. Owner-only `list_money_audit`; read-only Settings log; no clear/edit API. The only permitted UPDATE is the foreign-key `ON DELETE SET NULL` action when a user is deleted, and only when `actor_user_id` changes from the deleted user ID to `NULL` while every snapshot and other column stays identical; legacy databases migrate this trigger on open. Audit insert is inside the same outer transaction as the mutation (nested savepoints via `withTransaction`); failure rolls back the change with Arabic `MONEY_AUDIT_FAILED`. `restore_backup` appends its audit row to the freshly restored database after restore. Idempotent retries skip a second audit row.

---

## 3. Data, Input, Backup, and Network Hardening

### 3.1 Offline / no network

- Operation is fully offline and local: no external server, no cloud backups, no internet access during normal operation, no browser required. Auto-backup and all data remain local; settings persist in SQLite `settings`, not LocalStorage.

### 3.2 Backup and restore

- Manual backup uses `VACUUM INTO`; restore validates integrity before replacing the database: `PRAGMA integrity_check` must be `ok`, required tables (`accounts`, `journal_entries`, `journal_entry_lines`, `settings`, `sales`, `purchases`, `expenses`) must exist, and all journal entries must be balanced.
- Automatic backups:
  - Daily 13:00 to `C:\Backup` via Windows Task Scheduler (`AlZaytouna Daily Backup`) and `node src-core/auto-backup.mjs` → core `run_scheduled_backup` built on `createBackup()`; in-app catch-up on startup once per scheduled slot.
  - Filename pattern `zaytouna-backup-auto-YYYY-MM-DD-HHMMSS.sqlite`; never overwrite existing backup or live DB; validate every automatic backup; delete partial on validation failure and record Arabic error/status.
  - Retention pruning deletes only auto-named files older than 30 days; never deletes manual backups, live database, or unrelated files.
  - Failure handling: folder/disk/permission/database errors do not crash app or corrupt live DB; Arabic error recorded/surfaced.
  - Windows ACL hardening: before scheduled backup creation, `hardenBackupFolderPermissions` restricts the backup folder to current user's SID, `SYSTEM`, and `Administrators` (removing inherited `Authenticated Users`/`Users`); applied to existing `C:\Backup` and automatic backup files at audit time. `%LOCALAPPDATA%\AlZaytouna` and its database/DPAPI files were already restricted to current user, `SYSTEM`, `Administrators`.
- **Limitation:** ACL hardening is applied by the automatic-backup flow to `C:\Backup`; manual backups are saved to a user-chosen destination, which is not automatically covered by that folder-ACL step.

### 3.3 CSP and frontend/bridge boundaries

- Production CSP in `src-tauri/tauri.conf.json`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`.
- Dev CSP separately allows Vite HMR WebSocket/HTTP on `127.0.0.1:5173` and local bridge port `47821`; production remains restrictive.
- Dev bridge (`server/dev-bridge.mjs`):
  - Generates a random per-run secret (`AZ_DEV_BRIDGE_SECRET` may supply same value to both dev processes; otherwise fresh 32-byte hex secret written mode `0600` to per-user temp file, overridable with `AZ_DEV_BRIDGE_SECRET_FILE`, removed on exit).
  - Every data endpoint (`/api`, `/dev-session/token`, `/dev-session/clear`, `/health`) requires header `x-az-dev-bridge-secret`, compared in constant time via SHA-256 digests.
  - CORS allows only `http://127.0.0.1:5173` and `http://localhost:5173` (no `*`); other origins get `403`; missing/wrong secret gets `401`.
  - `/health` returns only `{ "ok": true }` — database path never exposed.
  - Vite `/api` and `/dev-session` dev proxies inject secret header server-side so browser never sees it; `src/api/bridge.js` uses relative paths through Vite origin; direct bridge calls without secret fail closed; packaged Tauri path unchanged.
  - `auth_create_initial_owner` rejected over HTTP (`403 DEV_BRIDGE_SETUP_FORBIDDEN`).

### 3.4 CSV, errors, and input limits

- CSV formula injection: `reportToCsv` and frontend `csvEscape`/`buildReportCsv`/`buildAnnualReportCsv` prefix string cell values starting with `=`, `+`, `-`, `@`, tab, or CR with `'`; numeric values (including negative numbers) unchanged.
- Error hardening: Arabic `AppError` codes (`INVALID_DATE_PRESET`, `UNKNOWN_REPORT`); dispatcher returns generic Arabic `INTERNAL_ERROR` instead of raw internal messages; CLI generic Arabic `BAD_REQUEST` for malformed JSON and generic error for unexpected failures; auto-backup/annual-report errors do not append raw technical messages; unknown annual report key not echoed.
- Input limits: `MAX_TEXT_LENGTH = 500` via `normalizeText` (`TEXT_TOO_LONG`); `MAX_LIST_ITEMS = 200` via `assertListLimit` (`TOO_MANY_ITEMS`) for purchase/COGS/wastage lines and pricing ingredients; dispatcher JSON request limit 200 KB (`PAYLOAD_TOO_LARGE`); CLI stdin limit 1 MB; generic command lookup/echo hardening.

### 3.5 Duplicate-request prevention and integrity

- Idempotency keys for money/stock creation commands: valid key 8–128 chars, canonical SHA-256 request hash excluding key/actor fields, unique `(command, actor_user_id, idempotency_key)`, conflict error `IDEMPOTENCY_KEY_CONFLICT` in Arabic.
- Keys are checked/recorded inside each service's existing `BEGIN IMMEDIATE` transaction so concurrent processes serialize and duplicate requests return the original record. Covered creation commands: `create_sale`, `create_purchase`, `create_cogs_entry`, `create_wastage_entry`, `create_expense`, `create_funding`, `create_asset`, `create_withdrawal`, `settle_withdrawal`, `create_liability`, `record_liability_payment`, `close_cash_session`.
- Frontend keys are per user intent (`createFormIntent()`), not per `call()`; rotate only on confirmed success/form reset/discard/new entry. Editing after a lost-response success is rejected as conflict and never auto-resent under a fresh key. No key sent = legacy behavior for direct API/CLI callers.
- Combined cash close is owner-only in core; client boolean ignored. Normal closing remains owner+accountant. Accepted trade-off: a combined close needs the owner present; revisit a confirmation-token workflow only if the accountant must independently perform combined closes.
- Database integrity: balanced journals enforced by CHECK and engine; unique active journal reference; transactions; foreign keys; constraints; timestamps; inventory subledger equality with 104; no deletion of linked transactions without accounting treatment.

---

## 4. Build, Repository, and Release Security

### 4.1 Build commit guard

- `scripts/commit-build.mjs` no longer runs `git add -A`. A postbuild snapshot commits only files already explicitly staged by a developer (`git diff --cached --name-only`), never stages anything itself, and refuses to commit (without failing the build) when a blocked path is staged: `Backup`, `backups/`, `*.sqlite*`, `*.db`, `*.bak`, `*.dpapi`, `auth-secrets*`, `.env*` (except `.env.example`), `node_modules/`, `dist/`, `src-tauri/target/`. Untracked files cannot be swept into a build commit.
- `.gitignore` includes `*.sqlite-journal`, `*.db`, `.env`, `.env.*` (with `!.env.example`), `auth-secrets.dpapi`, `*.dpapi`, `Backup`, `backups/`. Ignore rules do not untrack already-tracked files; `Backup` was removed from the current tree at `c3edf7f` but remains in reachable history (see §5).
- Tests `tests/commit-build.test.mjs` verify only explicitly staged safe files commit and blocked staged paths are refused without a new commit.

### 4.2 Build file-lock guard

- `scripts/lib/build-guard.mjs` runs before builds via `scripts/build-pc.mjs` and `scripts/tauri.mjs build`: stops/terminates a verified previous build process tree recorded in `src-tauri/target/.build-guard.json`, kills stray `makensis.exe`/project Tauri CLI, closes app instances launched from `src-tauri/target` (graceful then force tree kill; installed app untouched), deletes partial `nsis`/`wix` staging, writes/releases own lock, sets `AZ_BUILD_GUARD_ACTIVE=1` so nested wrappers skip guard.
- `scripts/build-pc.mjs` detects a target app instance blocking the build and retries up to 4 attempts with `[build] Build was blocked by an app instance ... retrying`.
- `scripts/tauri.mjs build` defaults to `--bundles nsis`; MSI/all opt-in via `npm run build:pc:msi`/`npm run build:pc:all`.
- Manual recovery notes (only if guard bypassed/error persists): stop project build processes/target app instances with PowerShell, remove stale `.build-guard.json` and partial `nsis`/`wix` staging, rebuild `npm run build`; verify `cargo --version`, `rustup show` (`stable-x86_64-pc-windows-msvc`), and sidecar `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe`. Full PowerShell snippets remain in archived project file and README.

### 4.3 Release artifacts and dependency checks

- Bundled Node runtime check at audit time: `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe` is Node `v26.15.1`, Authenticode-signed by OpenJS Foundation with Microsoft timestamp; SHA-256 `B1ACE379282A421FDD144E7B4B6870BEC23DABA268F8919E3405B307D7C5500E` matched installed Node and official `node-v26.15.1-win-x64.zip`; zip checksum checked against `nodejs.org/dist/v26.15.1/SHASUMS256.txt`.
- Installer/executable signing check at audit time: `Al-Zaytouna Accounting_1.0.0_x64-setup.exe`, MSI, and `al-zaytouna-accounting.exe` were **not digitally signed**; no code-signing certificate/thumbprint/sign command in `tauri.conf.json`. Code signing is pending in `TASKS.md`.
- `npm audit` reported 0 vulnerabilities at audit time.
- `cargo audit` could not run because `cargo-audit` was not installed; no registry/advisory data was checked. Pending in `TASKS.md`.

---

## 5. Known Risks and Limitations

1. **Unencrypted local data:** SQLite database and backups are not encrypted by the app. JWT auth protects application access only; direct filesystem access, Windows administrator access, or replacing/modifying the installed app bypasses it. Do not claim JWT encrypts the database.
2. **Same-Windows-user scheduled script / setup race:** scheduled backup is accessible to any process running as the same Windows user because the local script exists; this is within the documented local threat model. On a shared Windows PC, another process as the same user could race unconfigured first-owner setup; simple dev-bridge HTTP block is implemented, stronger per-launch setup token is an unanswered decision (`TASKS.md`).
3. **Legacy `Backup` database in Git history:** blob `f13e8ee` remains in reachable history even though removed from the tree at `c3edf7f`. At audit time, 98 revisions across local `main`, `backup/pre-email-fix`, working branch, `origin/main`, no tags; only DB-like path found was `Backup` (303104 bytes); secret-pattern scan across revisions found none (pattern names/presence only reported, no values printed). Snapshot inspection (names/counts only) showed no `users`/`refresh_tokens`/`auth_audit_log` tables and counts closely matching deterministic demo seed; contents were not read, so **owner confirmation that it is harmless demo data is pending**. History rewrite/force-push is prepared but **not executed**; exact runbook and pre-rewrite mirror path are in `TASKS.md`. If repo is public, ask GitHub Support to purge cached views/refs and check forks; if real credentials ever appear in removed files, revoke and replace them.
4. **Unsigned release artifacts:** NSIS setup, MSI, and exe were not digitally signed and no Tauri signing config exists; trusted certificate/signing configuration needed before release (`TASKS.md`).
5. **Cargo dependency audit gap:** `cargo audit` not run; Rust dependency advisory status is unknown until run (`TASKS.md`).
6. **Manual backups not ACL-hardened by automatic folder hardening:** automatic backup folder hardening applies to `C:\Backup`; manual backup destination is user-selected.
7. **Dev CSP is deliberately relaxed locally:** `devCsp` allows `'unsafe-inline'` scripts and localhost HMR/bridge connections for development; production CSP is restrictive. Dev bridge has per-run secret and origin allowlist, but development mode is not the release security boundary.
8. **Web deployment not implemented:** no hosted identity provider, network login, or shared multi-client database; future web support needs trusted backend/server-held key/secure cookies/central synchronized data as described in `SPEC.md` §5.15. Do not claim the offline desktop build is a web application.
9. **Backup/session interaction:** restoring a backup forces re-authentication and invalidates pre-restore sessions; this is implemented as a safety decision, not a limitation, and must remain preserved.
10. **Clearable logs vs append-only money audit:** auth audit and process log can be cleared by owner (clear actions traceable in process log); money audit is append-only with no clear/edit API. Treat the presence/absence of cleared auth/process logs accordingly during investigations.
11. **No anti-tamper:** app files/scripts/DB can be modified by an administrator or someone with filesystem access; the app does not attempt to defend against a compromised OS account or modified installation.

---

## 6. Pending Security Actions

Tracked in [`TASKS.md`](TASKS.md), including:

- Git history rewrite/force-push (prepared, not executed; owner approval required).
- Owner confirmation of legacy `Backup` snapshot harmlessness.
- Code-signing certificate + Tauri signing configuration.
- Rebuild/release Windows installer from current `main`; sign once certificate available.
- Run `cargo audit`.
- Shared-PC setup hardening decision (simple dev-bridge block vs per-launch setup token).
- Open security-relevant discrepancies and approved follow-ups (see `TASKS.md` §2).
