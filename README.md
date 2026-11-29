# DB Vision — AI-Powered Database Reviewer

DB Vision is an prototype-grade, local-first database code review, security hardening, and performance optimization platform powered by local Ollama AI models. It provides deep architectural analysis, deterministic health scoring (v2.2-evidence-based), false-positive-resistant security scanning, interactive ER diagrams, data quality profiling, and safe remediation migration planning.

---

## Key Features

1. **Local Ollama-Only AI Integration**: 100% local AI inference with configurable base URL (`OLLAMA_BASE_URL`) and default model (`OLLAMA_DEFAULT_MODEL`). Zero cloud AI dependencies.
2. **Evidence-Based Health Scoring (v2.2)**: 5 distinct dimensions (Security, Performance, Schema Design, Data Quality, Maintainability) scored on a 0–100 scale with confidence-weighted deductions and inspection normalization.
3. **Advanced Security & PII Scanning**: Heuristic-based credential and PII detection with hash format inspection (e.g. bcrypt `$2b$`) to eliminate false positives on hashed credentials.
4. **Multi-Database Adapters**: Full support for SQLite (with in-memory/file upload support and real transaction rollbacks), PostgreSQL, MySQL, and MongoDB.
5. **Remediation & Approval Center**: Transparent execution reporting with step-by-step validation, previewing migration SQL scripts, and applying/rejecting recommendations.
6. **ER Diagram & Schema Explorer**: Interactive visual schema relationship map and table detail browser with foreign key constraints and index inspection.
7. **Automated Test Suite**: Built-in test suite (`tests/**/*.test.js`) executed via Node.js native test runner.

---

## Getting Started

### Prerequisites
- **Node.js** (v18+ recommended)
- **Ollama** (running locally at `http://localhost:11434` with a model like `llama3` or `llama3.2:3b`)

### Installation & Execution

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment configuration:
   ```bash
   cp .env.example .env
   ```

3. Run development server (Express backend + Vite frontend):
   ```bash
   npm run dev
   ```

4. Run automated test suite:
   ```bash
   npm test
   ```

5. Build for production:
   ```bash
   npm run build
   ```

---

## Project Structure

- `/server.js`: Express server entry point mounting API routes and Vite middleware in development.
- `/server/adapters/`: Database adapters (SQLite, PostgreSQL, MySQL, MongoDB, Sample Databases).
- `/server/engine/`: Review engine, Security scanner, Health scorer, Performance & quality analyzers.
- `/server/ai/`: Ollama client, PII masker, SQL optimizer.
- `/src/`: React frontend (Pages, Components, Contexts, Tailwind CSS styling).
- `/tests/`: Automated unit and integration tests (`tests/**/*.test.js`).


---

## Notes on this release

- **Light theme** across every page; an error boundary keeps one failing page from blanking the app.
- **No more page reloads**: runtime data under `data/` is ignored by the Vite watcher and writes are batched.
- **AI Database Copilot** works with or without Ollama. Without it (or without the configured model) a built-in schema-aware rule engine answers; with it, answers come from the local model.
- **Remediation**: every finding with real SQL can be applied and rolled back. Advisory findings (no automatic SQL) are closed with **Mark as Reviewed**.
- **Reports & History**, **Settings**, **Export Database** and the **ER diagram** (scrollable, fit-to-width) are fixed.
- Fixes to SQLite databases persist in a working copy (`data/databases/*.working.sqlite` or `data/uploads/*.working.sqlite`); original `.sql` uploads are never overwritten.
- Demo login: use **Continue as Guest** on the sign-in page.

## Update notes (v3)

- **Account creation**: Name + Email → OTP e-mail → (only after the code is verified) create password. Mis-typed SMTP hosts such as `://gmail.com` are normalised to `smtp.gmail.com`; Gmail needs a 16-character *App Password*. In development, if the e-mail cannot be delivered the code is shown on screen.
- **Workspace creation**: Name, Description and a *Database Type* dropdown. SQLite → upload a `.sqlite/.db/.sql` file; PostgreSQL / MySQL → upload a file **or** fetch from a server; MongoDB → fetch from a server.
- **Fixes**: findings and recommendations are now unique per workspace (fixing one workspace can no longer affect another). Re-scans detect fixes that already exist in the database, so fixed items do not come back.
- **Settings → `.env`**: saving a new Ollama model / base URL rewrites `OLLAMA_MODEL` and `OLLAMA_BASE_URL` in `.env` and applies them immediately.
- **Audit Review**: *Execute Comprehensive Review* works whenever a database is attached (the connection is re-opened automatically).
- **Before vs After** (sidebar): baseline vs current health score, per-category deltas, resolved / remaining / new findings, structure changes and the SQL that was executed.

- **Before vs After snapshots**: a snapshot is saved on every scan, fix, rollback and manual review. Choose any saved date/time as the "before" and either another snapshot or the live database as the "after".

## Update notes (v5)

- **Sensitive flags** in *Data Quality & Profiler* now appear immediately (name-based detection for e-mail, phone, card, password, national ID, address, name, DOB) and are refined with sample values when a table is profiled.
- **Create & Upload / Create & Connect** opens the new workspace on its dashboard.
- **MongoDB**: username and password are optional (local Compass has none); a connection string (Atlas `mongodb+srv://…`) can be pasted instead. Connection test uses `ping`, so restricted Atlas users work.
- **MongoDB fixes**: *Apply Fix*, *Apply Verified Fixes* and the Approval Center translate the recommendations into native operations (create/drop index, add/remove field, create collection) and run them on the connected database. Rollback is translated the same way.
- **MongoDB SQL Optimizer**: write a JSON query (`{"collection":"orders","filter":{...},"sort":{...}}`); the optimizer runs `explain("executionStats")`, flags collection scans / in-memory sorts and offers a *Create this index in MongoDB* button. Execute and benchmark work for JSON queries too.
- **Health grade** is shown as a single letter (A–F) so it no longer overlaps.
- Project API responses no longer include stored passwords or the snapshot history.

## Update notes (v6)

- **Fixes run on a copy.** *Findings & Flaws* and the *Approval Center* never modify your original database. The first fix action creates a copy named `check(1)` (then `check(2)`...): SQLite → new file, MySQL / PostgreSQL → new database `<db>_fix1` on the same server (needs the CREATE DATABASE privilege), MongoDB → new database with all collections and indexes. The copy is opened automatically and **all** open findings are fixed there; the *Before vs After* page shows the improvement. Inside a copy, single fixes are applied directly.
- **MySQL / PostgreSQL fixes**: the generic fix SQL is translated into each dialect (backticks, `CREATE OR REPLACE VIEW`, `AUTO_INCREMENT` / `SERIAL` keys, `ADD COLUMN IF NOT EXISTS`, index drops with `ON table`, junction tables with real key types) and executed one statement at a time (MySQL previously rejected multi-statement scripts).
- **Advisory findings** (no automatic SQL) are recorded as approved policy decisions in `_schema_governance` of the copy and marked *reviewed*; they do not change the data model.
- **MongoDB AI Copilot** answers with JSON queries (`{"collection": ..., "filter": ...}` or `pipeline`) instead of SQL.

## Update notes (v7)

- **Copilot speed**: simple questions (describe a table/collection, open findings, health score, relationships, counts/previews) are answered instantly without the model; open-ended questions stream token by token and the model is kept loaded between questions. The chat no longer re-scans the live database on every message (it uses the latest audit snapshot) and prompts are compact.
- **MongoDB Copilot**: a JSON query is only offered when you actually ask to retrieve/count/filter data or ask for a query; other questions get a normal written answer.

## Convert Database (MySQL / PostgreSQL / SQLite / MongoDB)

Sidebar → **Convert Database** converts the database connected to the workspace to another engine
(all 12 directions between MySQL, PostgreSQL, SQLite and MongoDB).

- **Preview** shows the type mapping, generated schema and warnings without writing anything.
- **Download** produces a `.sqlite` file, a `.sql` script (MySQL/PostgreSQL) or a `.json` export (MongoDB).
- **Write to a server** creates the tables/collections in an existing target database. Credentials are not stored.
  Existing tables are never touched unless "Replace existing" is ticked.
- SQL → MongoDB: tables become collections, a single-column primary key becomes `_id`.
  MongoDB → SQL: the schema is inferred from the documents; nested objects/arrays become JSON columns.
- Not migrated: views, triggers, stored procedures, users/permissions. Non-portable defaults are skipped and listed as notes.

Code: `server/migration/`, route `server/routes/migrationRoutes.js`, UI `src/pages/MigrationPage.jsx`, tests `tests/migration.test.js`.

## Data storage (v4)

DB Vision's own data (users, workspaces, reviews, findings, recommendations, audit log, chat history, settings) is stored in a **SQLite database**, `data/dbvision.sqlite`. The earlier `data/db.json` file has been retired.

- **Normalized tables** with primary keys, foreign keys and `ON DELETE CASCADE`: `users`, `projects`, `project_snapshots`, `reviews`, `findings`, `recommendations`, `chat_messages`, `audit_logs`, `settings`, `meta`.
- **ACID transactions**: every save is one transaction, and only rows that changed are written. WAL mode protects against crashes.
- **Automatic upgrade**: if an old `data/db.json` exists, it is imported on first start and kept as `db.json.migrated`.
- **Driver**: uses `better-sqlite3` if installed (`npm install better-sqlite3`, works on Node 18+); otherwise the SQLite built into Node 22.5+ (`node:sqlite`).
- Code that uses the store is unchanged: `server/db/store.js` keeps the same methods, and `server/db/sqliteStorage.js` holds the schema and persistence.

This is separate from the databases you *analyze* (SQLite / MySQL / PostgreSQL / MongoDB), which are handled by the adapters.
