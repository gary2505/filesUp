# DB1Hub Studio — SQLite Feature Audit, Workflow, and Dev Plan

Goal: build DB1Hub SQLite support with SQLiteStudio-grade coverage, while keeping DB1Hub architecture/rules intact.

Core principle: **every visual action must generate transparent SQLite SQL/DDL that users can review, copy, rerun, and audit**.

---

## Source Baseline (audit references)

- SQLiteStudio gallery + features
  - https://sqlitestudio.pl/gallery
  - https://sqlitestudio.pl/features/
- SQLite docs
  - PRAGMA: https://www.sqlite.org/pragma.html
  - CREATE TABLE: https://www.sqlite.org/lang_createtable.html
  - CREATE TRIGGER: https://www.sqlite.org/lang_createtrigger.html
  - ATTACH: https://www.sqlite.org/lang_attach.html

---

## 1) SQLiteStudio Workflow Audit → DB1Hub Requirements

### 1.1 Connection / Database Manager

Must support:
- Open existing `.db`, `.sqlite`, `.sqlite3`
- Create new database file
- Recent databases
- Database groups/folders
- Attach/detach databases
- Read-only mode
- Encrypted DB profiles (SQLCipher / wxSQLite3 / System.Data.SQLite style compatibility profile)
- Connection PRAGMAs:
  - `foreign_keys`, `journal_mode`, `synchronous`, `cache_size`, `busy_timeout`, `temp_store`, `encoding`
- Connection test
- Unsaved-change warning before close

SQLite-specific notes:
- `PRAGMA encoding` is effectively creation-time (cannot change after DB exists).
- `foreign_keys` must be explicitly set per connection.
- `ATTACH` transactions across DB files are not crash-atomic when main DB is `:memory:` or when using WAL mode.

### 1.2 Object Explorer

Tree:
- Database
  - Tables
  - Views
  - Indexes
  - Triggers
  - Virtual tables
  - System tables
  - Attached databases

Context actions:
- Create, Edit, Rename, Drop, Duplicate, Copy DDL, Export, Refresh, Open Data, Open Structure

### 1.3 Create Database Workflow

1. Select path + file name
2. Choose engine/provider profile (SQLite native / SQLCipher profile / etc.)
3. Optional encryption/password
4. Configure initial PRAGMAs
5. Create DB
6. Open DB in explorer
7. Show empty schema + SQL editor tab

### 1.4 Table Designer

Tabs:
- **Structure**
  - Columns, type affinity, PK, NOT NULL, UNIQUE, DEFAULT, CHECK
  - Generated columns
  - Collation
  - Autoincrement
  - STRICT / WITHOUT ROWID options
- **Constraints**
  - Primary key, foreign key, unique, check
- **Indexes**
- **Triggers**
- **DDL Preview**
- **Data**

### 1.5 Data Editor

Must support:
- Grid view
- Inline edit
- Add/Delete row
- Commit/Rollback
- Filter/Sort/Search
- Pagination/limit
- NULL editor
- BLOB preview/editor
- Date/time helpers
- JSON preview
- Copy/paste CSV
- Import into table
- Generate test data

### 1.6 View Editor

Must support:
- Create view (visual + SQL)
- Edit SQL
- Preview results
- Dependencies
- DDL preview/copy
- `INSTEAD OF` trigger workflow for editable views

### 1.7 Index Editor

Must support:
- Normal index
- Unique index
- Partial index (`WHERE`)
- Expression index
- Column order + collation
- DDL preview
- Explain query impact

### 1.8 Trigger Editor

Must support:
- BEFORE / AFTER triggers on tables
- INSTEAD OF triggers on views
- INSERT / UPDATE / DELETE events
- UPDATE OF (column-specific)
- Trigger body editor
- Duplicate/Drop/Copy DDL
- DDL preview

### 1.9 SQL Editor

Must-have:
- Multi-tab SQL editor
- Syntax highlighting
- Autocomplete (tables/columns/functions/PRAGMAs)
- Formatter / pretty print
- Execute selection
- Execute full script
- Result grid + multiple result sets
- Error location mapping
- Query history
- DDL history
- Explain Query Plan
- Save/Open SQL files
- Ctrl/Cmd-click object navigation

### 1.10 Functions / Collations / Scripting

DB1Hub target:
- Scalar function editor
- Aggregate function editor
- Collation editor
- Script library
- Reusable snippets
- Test runner
- Sandbox + permission controls

### 1.11 Import / Export

Import:
- CSV, TSV, JSON, SQL dump, regex/text import, optional Excel

Export:
- SQL, CSV, JSON, HTML, XML, PDF, Markdown

### 1.12 SQLite Tools

- Vacuum
- Analyze / Optimize
- Integrity check
- Foreign key check
- Reindex
- Backup / Restore
- Compare schema
- Compare data
- ERD generation
- Sample data generation
- Safe table migration workflow
- Search across DB
- Dependency viewer
- DB size/statistics dashboard

### 1.13 Configuration

- Theme (light/dark/system)
- Editor font
- SQL formatter profile
- Result limit
- Auto-commit toggle
- Default PRAGMA profile
- Backup-before-DDL toggle
- Confirm destructive actions
- Plugin manager
- Keyboard shortcuts

---

## 2) Current DB1Hub Status vs Required SQLite Coverage

Current strengths already in DB1Hub:
- Multi-panel shell and workspace packs
- Query/editor baseline, schema and preview surfaces
- Connection management shell
- Command palette + settings infrastructure

Gaps to close for SQLite parity:
- Real SQLite backend execution (currently stubbed)
- Complete object explorer actions for SQLite object lifecycle
- Full table/view/index/trigger designers with DDL roundtrip
- Dedicated PRAGMA manager + profile presets
- DDL history + migration-safe schema operations
- Native import/export + generator tooling
- Encrypted provider integration path

---

## 3) Dev Plan (DB1Hub-aligned)

### Phase 1 — Foundation (MVP)

Deliver:
- Connection manager (open/create/recent/read-only/attach-detach/test)
- Object explorer (tables/views/indexes/triggers/system/attached)
- SQL editor core + result grid + explain + history
- Table designer v1 (structure/constraints/DDL/data)

Backend:
- Add SQLite engine (e.g., `rusqlite`)
- Implement real `db_query`, `db_schema`, `db_ping` (SQLite ping = local `SELECT 1`; no TCP dependency)
- Add create/open/attach/detach command set

### Phase 2 — Builders and Operations

Deliver:
- View editor
- Index editor
- Trigger editor
- Import/export flows
- PRAGMA profile manager
- Unsaved-change guard

Backend:
- Introspection endpoints (`sqlite_schema`, pragma-* helpers)
- Transaction-safe DDL operation wrappers
- File I/O pipeline for import/export

### Phase 3 — Advanced SQLiteStudio Parity

Deliver:
- Encrypted DB profile support
- Custom functions/collations/scripting toolbox
- Schema/data compare
- ERD + dependency graph
- Advanced data generation
- Plugin architecture baseline

Backend:
- Encryption-aware open flow
- Sandboxed script/function host strategy
- Long-running operation progress + cancellation

---

## 4) Proposed DB1Hub SQLite Workflow Contracts

Every UI action should produce:
1. Generated SQL/DDL preview
2. Execution path (run now / copy SQL / save SQL)
3. Audit event in DB1Hub logging
4. Structured result (ok/error + SQL + metadata)

Contract examples:
- `create_table` → emits full `CREATE TABLE` (+ optional index/trigger SQL)
- `alter_table` → emits migration strategy SQL (temp table copy when required)
- `create_view` → emits `CREATE VIEW` + optional `INSTEAD OF` trigger template
- `create_index` → emits full index statement including collation/order/where

---

## 5) SQLite Safety Defaults (recommended presets)

Default “balanced desktop” profile (editable by user):
- `PRAGMA foreign_keys = ON;`
- `PRAGMA journal_mode = WAL;`
- `PRAGMA synchronous = NORMAL;`
- `PRAGMA busy_timeout = 5000;`
- `PRAGMA temp_store = MEMORY;`

Warnings to surface in UI:
- WAL + attached multi-file transaction durability caveat
- Dangerous modes (`journal_mode=OFF`, overly weak sync)
- Deprecated/unsafe PRAGMAs should be labeled clearly

---

## 6) Acceptance Checklist

- [ ] Open/create SQLite DB works for `.db/.sqlite/.sqlite3`
- [ ] Attach/detach visible + queryable in explorer and SQL editor
- [ ] New table/view/index/trigger can be created via UI and via generated SQL
- [ ] DDL preview/copy available for every schema action
- [ ] Data grid supports edit + commit/rollback + import + export
- [ ] SQL editor supports history, formatting, error mapping, explain
- [ ] PRAGMA manager supports profile load/save/apply
- [ ] Unsaved-change warning works before close
- [ ] No DB1Hub module imports from filesUp P1/P2/P3/P4 feature code
- [ ] Rust commands return real results (no stub payloads)

---

## 7) Implementation Notes for This Repo

Suggested folder additions:

```
src/lib/db1hub/sqlite/
├── connection-dialog.svelte
├── pragma-manager.svelte
├── object-explorer.svelte
├── table-designer.svelte
├── view-editor.svelte
├── index-editor.svelte
├── trigger-editor.svelte
├── data-editor.svelte
├── import-export.svelte
└── tools-panel.svelte
```

Rust integration target:
- `src-tauri/src/db1hub.rs` (replace stub commands with real SQLite implementation)
- optional secure credential support: `src-tauri/src/keyring.rs`

---

This document is the working blueprint for SQLite parity in DB1Hub and should be updated whenever workflow scope changes.
