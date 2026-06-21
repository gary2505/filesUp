# DB1Hub Current Stage — 04-24-2026 (SQLiteStudio Parity Plan)

## Current audit snapshot (what exists now)

- DB1Hub shell/panels/stores are in place (`P0..P4`, query-lab, schema, infra, migration, cluster, AI, settings).
- Rust backend `src-tauri/src/db1hub.rs` already has real commands for `db_connect`, `db_query`, `db_ping`, `db_schema` and SQLite schema fetch via `sqlite_master` + `PRAGMA table_info`.
- Frontend DB execution path is still mostly mocked/stubbed:
  - `src/lib/db1hub/stores/query-lab.store.ts` → `runQuery` is stub (mock rows).
  - `src/lib/db1hub/connection-hub/connection-hub.service.ts` → `pingConnection` is stub timer.
  - `src/lib/db1hub/schema/SchemaInspector.svelte` → mock schema/cache, no real backend fetch yet.
  - `src/lib/db1hub/panels/P1-Navigator.svelte` → mock schema object list.
- Current connection model is server-oriented (`host/port/database`) and not yet SQLite file-first (`path`, `readOnly`, encryption profile, PRAGMA profile).

---

## Gap vs SQLiteStudio workflow

### ✅ Already partly covered

- Multi-tab query UX scaffold
- Connection list and active connection state
- Schema panel UI scaffold
- Result grid / history UI scaffolds
- Rust command registry and command shapes

### ❌ Missing for SQLiteStudio-level support

1. SQLite file workflow (open/create `.db/.sqlite/.sqlite3`, recent DB files, groups).
2. SQLite connection options (read-only, encryption profile, per-connection PRAGMA profile).
3. Real frontend-to-backend wiring for ping/query/schema (`safeInvoke` path).
4. Object explorer completeness (tables/views/indexes/triggers/virtual/system/attached DBs).
5. Table/View/Index/Trigger designer editors with DDL preview/copy/run.
6. Attach/detach DB manager + attached-db-aware tree and SQL UX.
7. SQL editor parity features (autocomplete, formatter, error mapping, object navigation, DDL history).
8. Data editor parity (inline edit, commit/rollback, null/blob/json helpers, import/generate).
9. Import/export coverage (CSV/TSV/JSON/SQL at minimum).
10. SQLite tools panel (`VACUUM`, `OPTIMIZE/ANALYZE`, `integrity_check`, `foreign_key_check`, `REINDEX`, backup/restore).
11. Unsaved-change guard across editors and app close.
12. Function/collation/scripting/plugin architecture track.

---

## Dev plan / to-do list (priority order)

## Phase A — Make existing stack real (highest priority)

- [ ] Replace `runQuery` stub with `safeInvoke('db_query', { connectionId, sql })` in `query-lab.store.ts`.
- [ ] Replace `pingConnection` stub with `safeInvoke('db_ping', { connectionId })` in `connection-hub.service.ts`.
- [ ] Replace `SchemaInspector` mock with `safeInvoke('db_schema', { connectionId })`.
- [ ] Replace `P1-Navigator` schema mock with backend schema response.
- [ ] Normalize frontend ↔ backend result shapes (`rowCount/row_count`, `durationMs/duration_ms`).
- [ ] Update stale comments/docs that still claim commands are stubs.

## Phase B — SQLite-first connection model

- [ ] Extend `ConnectionProfile` for SQLite mode:
  - [ ] `path`
  - [ ] `readOnly`
  - [ ] `pragmaProfileId`
  - [ ] `encryptionMode` + key reference (never raw secret)
- [ ] Update `AddConnectionModal` for SQLite file workflow (path picker + sqlite-only fields).
- [ ] Add create-new-db flow with initial PRAGMA setup.
- [ ] Add recent database file history + grouping in navigator.

### SQLite connection modal (spec + to-do)

#### Required fields (v1)

| Field | Purpose |
|---|---|
| Connection name | Friendly name in sidebar |
| Database file | Path picker for `.db`, `.sqlite`, `.sqlite3` |
| Mode | `Open existing` / `Create new` |
| Open as read-only | Safer inspection mode |
| Remember connection | Save in workspace |
| Test connection | Validate file + permissions |
| Connect button | Opens DB |

#### Modal blueprint (target UX)

**Connect to SQLite Database**

- Database file  
  `[ /project/app.db ] [Browse]`
- Database type  
  `[ Auto-detect ▾ ]`  
  - SQLite 3  
  - SQLCipher  
  - wxSQLite3
- Password  
  `[ Hidden unless needed ]`
- `[ Advanced options ▾ ]`

Footer actions:  
`[Test Connection]     [Connect]    [Cancel]`

#### Modal to-do list

- [ ] Add conditional UI rules:
  - [ ] Password only visible when encrypted type is selected.
  - [ ] Create-new fields shown only in `Create new` mode.
  - [ ] Read-only toggle hidden/disabled when creating a new DB.
- [ ] Add file flow:
  - [ ] Browse picker + manual path input.
  - [ ] Validate extension and path existence (open mode).
  - [ ] Validate parent folder write access (create mode).
- [ ] Add test/connect flow:
  - [ ] `Test connection` checks permissions + openability.
  - [ ] `Connect` persists profile (if remember enabled) and opens DB.
- [ ] Add advanced options group:
  - [ ] PRAGMA preset selector.
  - [ ] Busy timeout.
  - [ ] Journal/sync safety presets.
- [ ] Add safety UX:
  - [ ] Unsaved modal-change warning on cancel/close.
  - [ ] Clear inline errors and actionable messages.
  - [ ] Disable Connect until required fields pass validation.

#### Modal-focused mini plan (implementation order)

1. **M1 — UI + state shape**: finalize fields, mode switching, encrypted-type visibility.
2. **M2 — Validation layer**: file/path/permission/password checks and error UX.
3. **M3 — Action wiring**: test connection, save profile, connect/open behavior.
4. **M4 — Safety + polish**: unsaved warning, keyboard flow, accessibility labels.

## Phase C — SQLite schema/object parity

- [ ] Add full object explorer grouping: tables, views, indexes, triggers, virtual, system, attached.
- [ ] Add context menu actions: create/edit/rename/drop/duplicate/copy DDL/export/refresh/open data/open structure.
- [ ] Add attach/detach manager UI and show attached schema namespace.

## Phase D — Designers + transparent SQL/DDL

- [ ] Table Designer tabs: Structure / Constraints / Indexes / Triggers / DDL / Data.
- [ ] View Editor with SQL + preview + dependencies + DDL.
- [ ] Index Editor (unique/partial/expression/order/collation/where).
- [ ] Trigger Editor (BEFORE/AFTER/INSTEAD OF, events, UPDATE OF, body).
- [ ] For every action: generated SQL preview + copy + run + audit trail.

## Phase E — Data tools + import/export

- [ ] Data grid commit/rollback lifecycle.
- [ ] NULL/BLOB/JSON/date-time cell helpers.
- [ ] Import: CSV/TSV/JSON/SQL (regex text optional).
- [ ] Export: SQL/CSV/JSON/HTML/XML/PDF/Markdown.
- [ ] Built-in test data generator strategies.

## Phase F — SQLite operations + safety

- [ ] Tools panel: `VACUUM`, `PRAGMA optimize`, `integrity_check`, `foreign_key_check`, `REINDEX`, backup/restore.
- [ ] PRAGMA manager with presets and warnings (unsafe/deprecated flags).
- [ ] Unsaved-change warning before close/switch when editors are dirty.
- [ ] Safe defaults profile:
  - [ ] `foreign_keys=ON`
  - [ ] `journal_mode=WAL`
  - [ ] `synchronous=NORMAL`
  - [ ] `busy_timeout=5000`
  - [ ] `temp_store=MEMORY`

## Phase G — Advanced parity track

- [ ] Encrypted SQLite profiles (SQLCipher/wxSQLite3/System.Data.SQLite compatibility path).
- [ ] Custom SQL functions/collations/scripting sandbox.
- [ ] DDL history browser + replay.
- [ ] Schema compare/data compare/ERD/dependency graph.
- [ ] Plugin extension points.

---

## Immediate next sprint (recommended 7 tasks)

1. Wire `query-lab.store.ts` to real `db_query`.
2. Wire `connection-hub.service.ts` to real `db_ping`.
3. Wire `SchemaInspector.svelte` to real `db_schema`.
4. Replace `P1-Navigator` mock objects with real schema tree.
5. Add SQLite file-path fields to `ConnectionProfile` + modal.
6. Add Attach/Detach UI + backend command wiring.
7. Add SQL/DDL preview drawer as mandatory execution step for object actions.

---

## Definition of done for “SQLite usable like SQLiteStudio (core)”

- [ ] Open/create SQLite DB file from UI
- [ ] Run SQL and see real result/error/plan
- [ ] Browse full schema/object tree including attached DBs
- [ ] Create/edit table/view/index/trigger with DDL preview
- [ ] Edit data and commit/rollback safely
- [ ] Import/export core formats
- [ ] Run maintenance tools and integrity checks
- [ ] Receive unsaved-change warning and preserve user safety
