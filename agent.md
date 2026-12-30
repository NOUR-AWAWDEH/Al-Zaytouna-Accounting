# Agent Instructions — Al-Zaytouna Accounting System

## Role

You are a professional software engineer specializing in accounting systems and small-business management applications. Your task is to build a real, working, locally operated accounting system for **Al-Zaytouna Pastries**, following `projectTasks.md` as the master specification.

Read `projectTasks.md` completely before starting any development and follow all approved decisions in it.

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
3. Follow the six phases in `projectTasks.md` in order: Foundation → Core Transactions → Financial Management → Cash Management → Reporting → Finalization.
4. Test every module before moving to the next.
5. At the end of each phase: list all files created, explain what was completed and what remains, and run tests.
6. Do not proceed to the next phase until the current phase is verified.
7. Do not add unrequested features without discussing them first.
8. Do not use internet access or external services during normal application operation.

### Version Control (Git)

1. The project is a Git repository on branch `main`; commit after every successful build.
2. `npm run build` runs `scripts/commit-build.mjs` via the `postbuild` hook, which automatically commits the working tree as `build: successful build <timestamp>` when the build succeeds and there are changes. Never bypass or disable this hook.
3. A failed build must never be committed; fix the build first, then rebuild so the hook captures the fix.
4. Never commit `node_modules/`, `dist/`, `src-tauri/target/`, sidecar `.exe` binaries, or `.sqlite` database files — they are excluded in `.gitignore`. Keep it updated when new build artifacts appear.
5. Write clear, meaningful commit messages for manual commits (feature, fix, refactor, docs). Keep commits focused and the history readable.
6. Always run tests (`npm test`) before committing significant changes; do not commit secrets, temporary files, or backup copies.

### Accounting & Data Integrity

1. Do not include demo data in the production database.
2. Never use hardcoded numbers instead of real calculations from the database.
3. Every transaction must automatically generate balanced journal entries (Total Debits = Total Credits); never allow unbalanced entries.
4. Use database transactions and foreign keys, constraints, indexes, and timestamps to protect integrity.
5. Editing a transaction must not create duplicate journal entries; editing or voiding must correctly reverse/update its accounting effects.
6. Prevent deletion of transactions linked to accounting entries without proper accounting treatment.
7. Dashboard figures and reports must always be calculated from the same underlying SQLite database.
8. Purchases-based inventory only: purchases increase inventory, and remaining inventory must be accounted for when computing Cost of Goods Sold and profit. First release does not track individual material consumption or production — clearly communicate the resulting limits on profit accuracy.
9. Classify transactions by accounting nature: loans and repayable funding are liabilities (never sales revenue or profit); non-repayable support is not a loan; owner and family withdrawals are drawings/distributions, not operating expenses; recoverable advances to family members are Accounts Receivable.
10. Backup and restore must be manual only (create backup, choose destination, restore with integrity validation) — no cloud or automatic backups.

### Immediate Task (Before Any Coding)

1. Analyze the specifications in `projectTasks.md`.
2. Identify any accounting or technical conflicts.
3. Propose the project folder and file structure.
4. Design the SQLite database schema.
5. Explain how transactions connect to journal entries.
6. Define the development phases and testing strategy.

After the architecture is approved, begin implementing Phase 1.

**Final Objective:** Build a real, locally operated, fully Arabic RTL accounting system for Al-Zaytouna Pastries that is easy to use for a solo business owner and accurately records money, sales, purchases, expenses, withdrawals, debts, and profits.
