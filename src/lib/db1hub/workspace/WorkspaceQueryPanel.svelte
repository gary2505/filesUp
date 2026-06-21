<!--
FILE: src/lib/db1hub/workspace/WorkspaceQueryPanel.svelte
PURPOSE: Inline query editor + multi-result panel for the "Queries" workspace context tab.
         Run Current (cursor stmt) | Run All (all stmts) — keeps previous run groups.
         Results displayed as tabs per run group; each group has N result tabs + Messages + History.
         Stacked view available via toggle.
-->
<script lang="ts">
	// 🔍 SEARCH: "WorkspaceQueryPanel"
	// CRITICAL for next agent:
	// 1) Does NOT use query-lab.store or query-tabs.store — fully self-contained
	// 2) safeInvoke('db_query') called per-statement so each stmt yields its own ResultSet
	// 3) RunGroup[] newest-first; pinned runs survive Clear All; capped at MAX_RUNS total (unpinned)
	// 4) History stored in localStorage key 'db1hub_wqp_history'
	// 5) Drag-resize: mousedown on .divider -> pointermove on document -> pointerup releases
	import { safeInvoke } from '../system/ipc';
	import { invoke } from '@tauri-apps/api/core';
	import { connections } from '../stores/connection.store';
	import type { BackendSchemaObject } from '../types/db1hub.types';
	import { onMount } from 'svelte';
	import { autoCorrectIdentifiers, isReservedKeyword, quoteIdentifier } from '../types/db-reserved-keywords';
	import { db1hub } from '$lib/settings/registry';

	interface Props { dbId: string; initialSql?: string; databaseContext?: string; }
	let { dbId, initialSql = '', databaseContext = '' }: Props = $props();

	// ── Types ──────────────────────────────────────────────────────────────────
	type Row = Record<string, unknown>;

	interface ResultSet {
		id: string;
		label: string;
		sql: string;
		columns: string[];
		rows: Row[];
		rowCount: number;
		durationMs: number;
		error: string | null;
		/** null = SELECT, number = DML rows affected */
		affected: number | null;
	}

	interface RunGroup {
		id: string;
		ranAt: number;
		pinned: boolean;
		runNum: number;
		results: ResultSet[];
		messages: string[];
	}

	interface HistoryEntry {
		id: string;
		sql: string;
		ranAt: number;
		rowCount: number;
		error: string | null;
	}

	// ── State ──────────────────────────────────────────────────────────────────
	let sql            = $state('');
	let runs           = $state<RunGroup[]>([]);
	let activeRunId    = $state<string | null>(null);
	// 🔍 SEARCH: activeResultId — 'messages' | 'history' | result.id
	let activeResultId = $state<string | null>(null);
	let viewMode       = $state<'tabs' | 'stacked'>('tabs');
	let running        = $state(false);
	let runCounter     = $state(0);
	let textareaEl     = $state<HTMLTextAreaElement | undefined>(undefined);
	// 🔍 SEARCH: "sql copy overlay" | "sqlScrollTop" — scroll sync for per-statement copy buttons
	// CRITICAL for next agent: sqlScrollTop mirrors textarea scroll so copy buttons track line positions
	let sqlScrollTop   = $state(0);
	let sqlStmtCopied  = $state<number | null>(null);

	// 🔍 SEARCH: "sqlStmtPositions" — parse sql into statement blocks with Y offset per statement
	// CRITICAL for next agent:
	// 1) lineH=20 matches text-sm (leading-5); padT=12 matches p-3
	// 2) Blank lines (separator between appended stmts) act as delimiters
	// 3) top is relative to textarea content top (not scrolled)
	const sqlStmtPositions = $derived.by(() => {
		if (!sql.trim()) return [];
		const lineH = 20;
		const padT  = 12;
		const lines = sql.split('\n');
		const result: { stmt: string; top: number }[] = [];
		let stmtStartLine = 0;
		let stmtBuf: string[] = [];
		for (let i = 0; i <= lines.length; i++) {
			const line = i < lines.length ? lines[i] : '';
			if (line.trim() === '' && stmtBuf.length > 0) {
				result.push({ stmt: stmtBuf.join('\n'), top: padT + stmtStartLine * lineH });
				stmtBuf = [];
				stmtStartLine = i + 1;
			} else if (line.trim() !== '') {
				if (stmtBuf.length === 0) stmtStartLine = i;
				stmtBuf.push(line);
			}
		}
		return result;
	});
	let history        = $state<HistoryEntry[]>([]);
	// sort for current result grid
	let sortCol        = $state<string | null>(null);
	let sortAsc        = $state(true);

	// Resizable split: editorPct is editor % of left panel height
	let editorPct      = $state(30);
	let vDragging      = $state(false);
	let hDragging      = $state(false);
	let hSplitPct      = $state(80);
	let leftPanelEl    = $state<HTMLElement | undefined>(undefined);
	let containerEl    = $state<HTMLElement | undefined>(undefined);
	// Right panel: column picker
	let rightTableName   = $state('');
	let rightColAll      = $state(true);
	let rightColSelected = $state<Set<string>>(new Set());
	// 🔍 SEARCH: "cachedRightCols" — persists last non-empty column list; never reset to [] (survives SELECT * sql rewrites)
	// CRITICAL for next agent: updated from activeResult (real run) OR from schemaMap on table switch
	let cachedRightCols  = $state<string[]>([]);
	// 🔍 SEARCH: "schemaMap" — full DB schema map: tableName → column names; loaded once on mount
	// CRITICAL for next agent: populated by db_schema IPC on mount; used for knownTables list + instant column load on table switch
	let schemaMap        = $state<Map<string, string[]>>(new Map());
	// 🔍 SEARCH: "joinSelections state" — per-table join checkbox + join type
	// CRITICAL for next agent:
	// 1) Map key = table name; value = {checked, type}
	// 2) Reset to new Map() whenever rightTableName changes (table switch)
	// 3) pushRightSelect reads this to append JOIN clauses
	let joinSelections   = $state<Map<string, { checked: boolean; type: string }>>(new Map());
	// 🔍 SEARCH: "rightStmtType" — statement type selector in right panel; SELECT by default
	// CRITICAL for next agent:
	// 1) When INSERT/UPDATE/DELETE selected, pushRightSelect appends the extra statement after the SELECT
	// 2) INSERT uses all non-PK cols for values placeholder
	// 3) Changing table resets stmtType back to SELECT
	let rightStmtType = $state<'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE'>('SELECT');
	// 🔍 SEARCH: "sqlInline" — toggle between multi-line cols and single-line cols in generated SQL
	let sqlInline = $state(true);

	const MAX_RUNS    = 20;

	// ── Derived ────────────────────────────────────────────────────────────────
	let conn         = $derived($connections.find((c) => c.id === dbId) ?? null);
	let activeRun    = $derived(runs.find((r) => r.id === activeRunId) ?? null);
	let activeResult = $derived.by(() => {
		if (!activeResultId || activeResultId === 'messages' || activeResultId === 'history') return null;
		return activeRun?.results.find((r) => r.id === activeResultId) ?? null;
	});

	// 🔍 SEARCH: "ensure MSSQL query context" — re-assert the table-scoped database before bare-name SQL runs
	// CRITICAL for next agent:
	// 1) Query tabs opened from an MSSQL table carry databaseContext=DB name (e.g. fxasp)
	// 2) WorkspaceQueryPanel rewrites [db].[dbo].[Table] → FROM Table for SSMS-like UX, so we MUST switch the live session first
	// 3) Safe no-op for non-MSSQL tabs or ad-hoc query tabs with no bound databaseContext
	async function ensureMssqlDatabaseContext(): Promise<void> {
		const db = databaseContext.trim();
		if (conn?.driver !== 'mssql' || !db) return;
		await safeInvoke<string | null>('mssql_use_database', { connectionId: dbId, database: db }, () => null);
	}

	// 🔍 SEARCH: "sorted result rows" — client-side sort within current ResultSet
	let sortedRows = $derived.by(() => {
		if (!activeResult || !sortCol) return activeResult?.rows ?? [];
		const col = sortCol;
		return [...activeResult.rows].sort((a, b) => {
			const av = a[col] ?? '';
			const bv = b[col] ?? '';
			const cmp = String(av).localeCompare(String(bv), undefined, { numeric: true });
			return sortAsc ? cmp : -cmp;
		});
	});

	// 🔍 SEARCH: "rightCols derived" — columns from last active result; falls back to cachedRightCols
	// CRITICAL for next agent:
	// 1) When a SELECT has been run, activeResult.columns takes priority
	// 2) cachedRightCols holds last non-empty list — updated by $effect below, never reset to []
	// 3) Never returns [] when cached list exists — columns panel always stays visible
	const rightCols = $derived(
		activeResult?.columns?.length
			? activeResult.columns
			: (cachedRightCols.length ? cachedRightCols : parseSelectCols(sql))
	);

	// 🔍 SEARCH: "cachedRightCols effect" — updates cache ONLY from real query results, not from sql text
	// CRITICAL for next agent:
	// 1) ONLY update cachedRightCols from activeResult.columns (real run) — never from parseSelectCols
	// 2) parseSelectCols(sql) changes when pushRightSelect rewrites sql with fewer cols → would corrupt cache
	// 3) cachedRightCols must represent ALL columns of the table, not just the selected subset
	$effect(() => {
		if (activeResult?.columns?.length) cachedRightCols = activeResult.columns;
	});
	// 🔍 SEARCH: "knownTables derived" — all table names: schema first, fallback to history
	// CRITICAL for next agent:
	// 1) schemaMap populated on mount via db_schema — shows ALL tables regardless of query history
	// 2) history-based extraction is fallback when schema not yet loaded
	const knownTables = $derived.by(() => {
		if (schemaMap.size > 0) {
			return [...schemaMap.keys()];
		}
		// fallback: extract from history
		const set = new Set<string>();
		for (const entry of history) {
			const m = entry.sql.match(/\bFROM\s+["'`]?(\w+)["'`]?/gi);
			if (m) for (const raw of m) {
				const name = raw.replace(/^FROM\s+["'`]?/i, '').replace(/["'`]?$/, '').trim();
				if (name) set.add(name);
			}
		}
		if (rightTableName) set.add(rightTableName);
		return [...set];
	});

	// ── History persistence ────────────────────────────────────────────────────
	async function loadHistory(): Promise<HistoryEntry[]> {
		try {
			const sf = await db1hub.loadSession();
			return (sf.wqpHistory as HistoryEntry[]) ?? [];
		} catch { return []; }
	}
	function saveHistory(entries: HistoryEntry[]) {
		db1hub.saveSession({ wqpHistory: entries.slice(0, 100) });
	}

	// 🔍 SEARCH: "schema load effect" — reloads schemaMap when dbId changes
	// CRITICAL for next agent:
	// 1) Runs whenever dbId prop changes (connection switch)
	// 2) schemaMap drives knownTables list in right panel
	// 3) On table select, cachedRightCols updated from schemaMap instantly (no query needed)
	$effect(() => {
		const id = dbId;
		if (!id) return;
		const load = async () => {
			await ensureMssqlDatabaseContext();
			const schema = await safeInvoke<BackendSchemaObject[] | null>(
				'db_schema', { connectionId: id }, () => null
			);
			if (schema) {
				const m = new Map<string, string[]>();
				for (const obj of schema) {
					if (obj.kind === 'table' || obj.kind === 'view') {
						m.set(obj.name, obj.columns.map((c) => c.name));
					}
				}
				schemaMap = m;
			}
		};
		void load();
	});

	// 🔍 SEARCH: "qualified FROM parser" | "mssql bare table name"
	// CRITICAL for next agent:
	// 1) Query tabs may start with qualified MSSQL names like fxasp.dbo.Company or fxasp..Company.
	// 2) Column/schema maps in this panel are keyed by bare object name (Company), so expansion must normalize to the LAST identifier segment.
	// 3) do-not-break rule: only simple default SELECT * templates should auto-expand; user-authored SQL stays untouched.
	const SIMPLE_DEFAULT_STAR_SELECT_RE = /^\s*SELECT\s+(?:TOP\s*\(\d+\)\s+)?\*\s+FROM\s+(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)(?:\.(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)?)?(?:\.(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+))?(?:\s+LIMIT\s+\d+)?\s*;?\s*$/i;

	function stripIdentifierWrapper(part: string): string {
		return part.replace(/^\[|\]$/g, '').replace(/^"|"$/g, '').replace(/^`|`$/g, '');
	}

	function extractPrimaryTableName(text: string): string | null {
		const fromMatch = text.match(/\bFROM\s+(.+?)(?:\s+WHERE\b|\s+GROUP\s+BY\b|\s+ORDER\s+BY\b|\s+LIMIT\b|\s+OFFSET\b|\s+FETCH\b|\s*;\s*$|\s*$)/i);
		if (!fromMatch) return null;
		const parts = fromMatch[1].match(/"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+/g);
		if (!parts || parts.length === 0) return null;
		return stripIdentifierWrapper(parts[parts.length - 1]);
	}

	// 🔍 SEARCH: "expand SELECT * once" — replace SELECT * with named cols once schema + sql are both ready
	// CRITICAL for next agent:
	// 1) Reacts to BOTH sql and schemaMap — waits for whichever is slower (COUNT check vs schema load)
	// 2) sqlExpandedOnce gate fires exactly once per component instance (component is {#key tabId} remounted)
	// 3) Only expands the initial template pattern "SELECT * FROM name LIMIT N;" — leaves user edits alone
	let sqlExpandedOnce = $state(false);
	// 🔍 SEARCH: "pagination state" — table pagination: total rows from COUNT, current page, base SQL for re-runs
	// CRITICAL for next agent: pgColSql holds SELECT cols\nFROM tbl without LIMIT — goToPage appends LIMIT/OFFSET
	let pgTotalRows  = $state(0);
	let pgPage       = $state(1);
	const pgPageSize = 200;
	let pgTblName    = $state('');
	let pgColSql     = $state('');
	const pgTotalPages = $derived(pgTotalRows > pgPageSize ? Math.ceil(pgTotalRows / pgPageSize) : 0);
	$effect(() => {
		if (sqlExpandedOnce) return;
		if (schemaMap.size === 0 || !sql) return;
		// 🔍 SEARCH: "expand SELECT * driver-aware" — MSSQL uses TOP(200), others LIMIT 200
		// CRITICAL: allows qualified MSSQL names (db.schema.table) but only for the simple default template.
		if (!SIMPLE_DEFAULT_STAR_SELECT_RE.test(sql)) { sqlExpandedOnce = true; return; }
		const tblName = extractPrimaryTableName(sql);
		if (!tblName) { sqlExpandedOnce = true; return; }
		const cols = schemaMap.get(tblName);
		if (!cols || cols.length === 0) { sqlExpandedOnce = true; return; }
		const driver = conn?.driver ?? 'sqlite';
		const qs = (s: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !isReservedKeyword(driver, s)) ? s : quoteIdentifier(driver, s);
		const colList = cols.map(qs).join(', ');
		// preserve row cap only if original sql had it (i.e. table has >= 200 rows)
		const hasCap = /\bLIMIT\b|\bTOP\b/i.test(sql);
		const expandedBase = driver === 'mssql'
			? `SELECT TOP (200) ${colList}\nFROM ${qs(tblName)}`
			: `SELECT ${colList}\nFROM ${qs(tblName)}`;
		pgTblName = tblName;
		// pgColSql = base without any row cap (used by goToPage for OFFSET/FETCH or LIMIT/OFFSET)
		pgColSql = `SELECT ${colList}\nFROM ${qs(tblName)}`;
		// show the capped version in editor only when the source query had a cap (>= 200 rows)
		sql = hasCap ? `${expandedBase};` : `${pgColSql};`;
		if (textareaEl) textareaEl.value = sql;
		sqlExpandedOnce = true;
	});

	onMount(() => {
		void (async () => { history = await loadHistory(); })();
		// 🔍 SEARCH: "default sql template" — shown on first open when editor is empty
		// CRITICAL for next agent: only set when sql is empty; does NOT override loaded/saved sql
		if (!sql) {
			if (initialSql) {
				// 🔍 SEARCH: "count check strip limit" — COUNT first, then set sql ONCE
				// CRITICAL for next agent:
				// 1) COUNT runs BEFORE setting sql to avoid double-assignment (which triggers double-load)
				// 2) sql is set exactly once — either with or without LIMIT 200
				// 3) Do NOT set sql before the COUNT resolves when LIMIT 200 is present
				// 🔍 SEARCH: "count check driver-aware" — MSSQL: TOP(200) pattern; SQLite: LIMIT 200
				const hasMssqlTop = /SELECT\s+TOP\s*\(\d+\)/i.test(initialSql);
				const hasSqliteLimit = initialSql.includes('LIMIT 200');
				if (hasMssqlTop || hasSqliteLimit) {
					const countSql = hasMssqlTop
						? initialSql
							.replace(/SELECT\s+TOP\s*\(\d+\)\s+\*/i, 'SELECT COUNT(*) AS _c')
							.replace(/;?\s*$/, ';')
						: initialSql
							.replace(/SELECT\s+\*\s+FROM\s+/i, 'SELECT COUNT(*) AS _c FROM ')
							.replace(/\s+LIMIT\s+\d+\s*;?\s*$/, ';');
					void ensureMssqlDatabaseContext().then(() => safeInvoke<{ columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null>(
						'db_query', { connectionId: dbId, sql: countSql }, () => null
					)).then((raw) => {
						if (raw?.rows?.[0]) {
							const cnt = Number(raw.rows[0]['_c'] ?? raw.rows[0]['COUNT(*)'] ?? 999);
							pgTotalRows = cnt; // 🔍 SEARCH: "pgTotalRows set" — drives pagination
							if (hasMssqlTop) {
								sql = cnt < 200
									? initialSql.replace(/SELECT\s+TOP\s*\(200\)\s+/i, 'SELECT ')
									: initialSql;
							} else {
								sql = cnt < 200
									? initialSql.replace(/\s+LIMIT\s+200\s*;?\s*$/, ';')
									: initialSql;
							}
						} else {
							sql = initialSql;
						}
					});
				} else {
					sql = initialSql;
				}
			} else {
				sql = 'SELECT id, roleID, "user-name", "user-email"\nFROM users;';
				rightTableName = 'users';
				rightColAll = false;
				rightColSelected = new Set(['id', 'roleID', 'user-name', 'user-email']);
			}
		}
		// 🔍 SEARCH: "load-query event" — DDL panel → Query sends SQL here
		const loadHandler = (e: Event) => {
			const detail = (e as CustomEvent<string>).detail;
			if (detail) { sql = detail; textareaEl?.focus(); }
		};
		// 🔍 SEARCH: "run-query events" — P2 tab strip ▶ + chevron dropdown triggers these
		// CRITICAL for next agent: all four events dispatched from P2-Workspace tab strip
		const runCurrHandler  = () => runCurrent();
		const runSelHandler   = () => runSelection();
		const runAllHandler   = () => runAll();
		const clearHandler    = () => clearRuns();
		window.addEventListener('db1hub:load-query',          loadHandler);
		window.addEventListener('db1hub:run-query-current',   runCurrHandler);
		window.addEventListener('db1hub:run-query-selection', runSelHandler);
		window.addEventListener('db1hub:run-query-all',       runAllHandler);
		window.addEventListener('db1hub:clear-query-results', clearHandler);
		return () => {
			window.removeEventListener('db1hub:load-query',          loadHandler);
			window.removeEventListener('db1hub:run-query-current',   runCurrHandler);
			window.removeEventListener('db1hub:run-query-selection', runSelHandler);
			window.removeEventListener('db1hub:run-query-all',       runAllHandler);
			window.removeEventListener('db1hub:clear-query-results', clearHandler);
		};
	});

	// 🔍 SEARCH: "query stmt count dispatch" — tells P2 tab strip how many statements exist (for chevron visibility)
	$effect(() => {
		const count = countStatements(sql);
		window.dispatchEvent(new CustomEvent('db1hub:query-stmt-count', { detail: count }));
	});

	// Count top-level SQL statements (SELECT/INSERT/UPDATE/DELETE/CREATE)
	function countStatements(text: string): number {
		const stmts = splitStatements(text);
		return stmts.filter((s) => /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b/i.test(s.sql)).length;
	}

	// ── SQL utilities ──────────────────────────────────────────────────────────
	// 🔍 SEARCH: "normalizeSql" | "auto-semicolon" — inserts ";" before SQL keywords when missing
	// CRITICAL for next agent:
	// 1) Only inserts ";" when keyword follows a word/quote char without a prior ";"
	// 2) Called at start of splitStatements — normalizes input before semicolon-split step
	// 3) Does NOT handle keywords inside string literals (acceptable trade-off)
	function normalizeSql(text: string): string {
		return text.replace(
			/([\w)'"])([ \t\n\r]+)(SELECT|INSERT|UPDATE|DELETE|CREATE|TRUNCATE|DROP|ALTER)\b/gi,
			(_, before, ws, kw) => `${before};${ws}${kw}`
		);
	}

	// 🔍 SEARCH: "splitStatements" — splits on ; OR on SQL keyword boundary (any whitespace before keyword)
	// CRITICAL for next agent:
	// 1) Calls normalizeSql first to insert missing ";" between statements
	// 2) Splits on ; first (semicolon-delimited), then on keyword boundaries within each chunk
	// 3) Keyword split triggers on ANY whitespace before keyword (space/tab/newline) — not just newline
	// 4) Only splits when there is content BEFORE the keyword (kwStart > last) to avoid splitting the first stmt
	const SQL_KW_RE = /([ \t\n]+)(SELECT|INSERT|UPDATE|DELETE|CREATE|TRUNCATE|DROP|ALTER)\b/gi;

	function splitStatements(text: string): Array<{ sql: string; label: string }> {
		const stmts: Array<{ sql: string; label: string }> = [];
		// 🔍 SEARCH: "normalizeSql call" — insert missing semicolons before parsing
		text = normalizeSql(text);

		// Step 1: split on semicolons respecting string literals
		const semiChunks: string[] = [];
		let buf = '';
		let inStr = false;
		let strCh = '';
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (!inStr && (ch === "'" || ch === '"')) {
				inStr = true; strCh = ch; buf += ch;
			} else if (inStr && ch === strCh && text[i - 1] !== '\\') {
				inStr = false; buf += ch;
			} else if (!inStr && ch === ';') {
				semiChunks.push(buf);
				buf = '';
			} else {
				buf += ch;
			}
		}
		semiChunks.push(buf);

		// Step 2: within each semi-chunk, further split on SQL keyword preceded by any whitespace
		for (const chunk of semiChunks) {
			const parts: string[] = [];
			let last = 0;
			let m: RegExpExecArray | null;
			SQL_KW_RE.lastIndex = 0;
			while ((m = SQL_KW_RE.exec(chunk)) !== null) {
				// kwStart = position of the keyword itself (after the whitespace)
				const kwStart = m.index + m[1].length;
				if (kwStart > last) {
					const before = chunk.slice(last, kwStart).trim();
					if (before) {
						parts.push(chunk.slice(last, kwStart));
						last = kwStart;
					}
				}
			}
			parts.push(chunk.slice(last));

			for (const part of parts) {
				const t = part.trim();
				if (t) stmts.push({ sql: t, label: extractTitle(part) || guessLabel(t) });
			}
		}

		return stmts;
	}

	// 🔍 SEARCH: "extractTitle" — reads -- title: or -- name: comment above statement
	function extractTitle(raw: string): string {
		const m = raw.match(/--\s*(?:title|name)\s*:\s*(.+)/i);
		return m ? m[1].trim() : '';
	}

	function guessLabel(s: string): string {
		const clean = s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
		const up = clean.toUpperCase();
		const tbl = (kw: string) => {
			const m = clean.match(new RegExp(`${kw}\\s+(?:INTO\\s+)?"?(\\w+)"?`, 'i'));
			return m ? m[1] : '';
		};
		if (up.startsWith('SELECT')) { const t = tbl('FROM'); return t || 'SELECT'; }
		if (up.startsWith('INSERT')) { const t = tbl('INSERT'); return t ? `INSERT ${t}` : 'INSERT'; }
		if (up.startsWith('UPDATE')) { const t = tbl('UPDATE'); return t ? `UPDATE ${t}` : 'UPDATE'; }
		if (up.startsWith('DELETE')) return 'DELETE';
		if (up.startsWith('CREATE')) return 'CREATE';
		if (up.startsWith('DROP'))   return 'DROP';
		if (up.startsWith('ALTER'))  return 'ALTER';
		return clean.split(/\s+/).slice(0, 2).join(' ') || 'SQL';
	}

	// 🔍 SEARCH: "getStatementAtCursor" — returns statement containing cursor position
	function getStatementAtCursor(): { sql: string; label: string } | null {
		if (!textareaEl) return null;
		const pos = textareaEl.selectionStart;
		const text = sql;
		let start = 0;
		let inStr = false;
		let strCh = '';
		for (let i = 0; i < pos; i++) {
			const ch = text[i];
			if (!inStr && (ch === "'" || ch === '"')) { inStr = true; strCh = ch; }
			else if (inStr && ch === strCh) { inStr = false; }
			else if (!inStr && ch === ';') { start = i + 1; }
		}
		inStr = false; strCh = '';
		let end = text.length;
		for (let i = start; i < text.length; i++) {
			const ch = text[i];
			if (!inStr && (ch === "'" || ch === '"')) { inStr = true; strCh = ch; }
			else if (inStr && ch === strCh) { inStr = false; }
			else if (!inStr && ch === ';') { end = i; break; }
		}
		const stmt = text.slice(start, end).trim();
		if (!stmt) return null;
		return { sql: stmt, label: extractTitle(text.slice(start, end)) || guessLabel(stmt) };
	}

	// 🔍 SEARCH: "extractCreateTableName" — parses CREATE TABLE [IF NOT EXISTS] tableName(
	// Returns the bare table name string, or null if stmt is not a CREATE TABLE
	function extractCreateTableName(s: string): string | null {
		const m = s.match(/^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|`([^`]+)`|'([^']+)'|\[([^\]]+)\]|(\w+))\s*\(/i);
		if (!m) return null;
		return m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? null;
	}

	// ── Execution ──────────────────────────────────────────────────────────────
	// 🔍 SEARCH: "execute stmts" — runs each statement sequentially, collects into one RunGroup
	async function execute(stmts: Array<{ sql: string; label: string }>) {
		if (running || stmts.length === 0 || !dbId) return;
		running = true;
		await ensureMssqlDatabaseContext();
		runCounter++;
		const groupId = crypto.randomUUID();
		const messages: string[] = [];
		const results: ResultSet[] = [];
		const historyEntries: HistoryEntry[] = [];

		type RawResult = { columns: string[]; rows: Row[]; row_count: number; duration_ms: number } | null;
		for (const { sql: s, label } of stmts) {
			let correctedSql = autoCorrectIdentifiers(conn?.driver ?? 'sqlite', s);

			// 🔍 SEARCH: "CREATE TABLE pre-check" — check existence BEFORE running CREATE TABLE
			// CRITICAL: avoids confusing 'Query failed' errors; gives clear 'already exists' message
			if (conn?.driver === 'sqlite') {
				const tblName = extractCreateTableName(s);
				if (tblName !== null) {
					const safeName = tblName.replace(/'/g, "''");
					const checkSql = `SELECT name FROM sqlite_master WHERE type='table' AND name='${safeName}'`;
					const check = await safeInvoke<RawResult>('db_query', { connectionId: dbId, sql: checkSql }, () => null);
					if (check && check.row_count > 0) {
						results.push({ id: crypto.randomUUID(), label, sql: s, columns: [], rows: [], rowCount: 0, durationMs: 0, error: `Table "${tblName}" already exists.`, affected: null });
						messages.push(`${label}: Table "${tblName}" already exists`);
						historyEntries.push({ id: crypto.randomUUID(), sql: s, ranAt: Date.now(), rowCount: 0, error: `Table "${tblName}" already exists` });
						continue;
					}
					// Table doesn't exist — strip IF NOT EXISTS (redundant now)
					correctedSql = correctedSql.replace(/\bIF\s+NOT\s+EXISTS\b\s*/i, '');
				}
			}

			// 🔍 SEARCH: "execute db_query invoke" — direct invoke to capture real backend error message
			let raw: RawResult = null;
			let rawErr = '';
			try {
				raw = await invoke<RawResult>('db_query', { connectionId: dbId, sql: correctedSql });
			} catch (e: unknown) {
				rawErr = String((e as { message?: string })?.message ?? e);
			}
			if (raw) {
				const isSelect = raw.columns.length > 0;
				const rs: ResultSet = {
					id: crypto.randomUUID(), label, sql: s,
					columns: raw.columns, rows: raw.rows,
					rowCount: raw.row_count, durationMs: raw.duration_ms,
					error: null, affected: isSelect ? null : raw.row_count,
				};
				results.push(rs);
				messages.push(isSelect
					? `${label}: ${raw.row_count} row${raw.row_count !== 1 ? 's' : ''} returned (${raw.duration_ms}ms)`
					: `${label}: ${raw.row_count} row${raw.row_count !== 1 ? 's' : ''} affected (${raw.duration_ms}ms)`
				);
				historyEntries.push({ id: crypto.randomUUID(), sql: s, ranAt: Date.now(), rowCount: raw.row_count, error: null });
			} else {
				const displayErr = rawErr
					? `Query failed: ${rawErr}`
					: 'Query failed — check connection and syntax.';
				const rs: ResultSet = {
					id: crypto.randomUUID(), label, sql: s,
					columns: [], rows: [], rowCount: 0, durationMs: 0,
					error: displayErr, affected: null,
				};
				results.push(rs);
				messages.push(`${label}: ERROR`);
				historyEntries.push({ id: crypto.randomUUID(), sql: s, ranAt: Date.now(), rowCount: 0, error: 'Query failed' });
			}
		}

		const group: RunGroup = { id: groupId, ranAt: Date.now(), pinned: false, runNum: runCounter, results, messages };
		// Keep pinned runs + newest MAX_RUNS unpinned
		const pinned = runs.filter((r) => r.pinned);
		const unpinned = runs.filter((r) => !r.pinned).slice(0, MAX_RUNS - 1);
		runs = [group, ...pinned, ...unpinned];
		activeRunId = groupId;
		activeResultId = results[0]?.id ?? 'messages';
		sortCol = null;
		sortAsc = true;

		// Persist history
		history = [...historyEntries, ...history].slice(0, 100);
		saveHistory(history);
		running = false;
	}

	// 🔍 SEARCH: "normalizeAndUpdate" — auto-fix missing semicolons in sql before run
	// CRITICAL for next agent:
	// 1) Always call before any execute() — normalizes sql state AND updates textarea value
	// 2) Only updates sql when normalization changes something (avoids dirty state on no-op)
	// 3) getStatementAtCursor reads sql AFTER normalization for correct cursor-based splitting
	function normalizeAndUpdate(): void {
		const normalized = normalizeSql(sql);
		if (normalized !== sql) {
			sql = normalized;
			if (textareaEl) textareaEl.value = normalized;
		}
	}

	function runCurrent() {
		normalizeAndUpdate();
		const stmt = getStatementAtCursor();
		if (stmt) { execute([stmt]); return; }
		const stmts = splitStatements(sql);
		if (stmts.length > 0) execute([stmts[0]]);
	}

	function runAll() {
		normalizeAndUpdate();
		const stmts = splitStatements(sql);
		execute(stmts);
	}

	function runSelection() {
		if (!textareaEl) return;
		const { selectionStart, selectionEnd, value } = textareaEl;
		if (selectionStart === selectionEnd) { runCurrent(); return; }
		const stmts = splitStatements(normalizeSql(value.slice(selectionStart, selectionEnd).trim()));
		execute(stmts);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.ctrlKey && !e.shiftKey && e.key === 'Enter') { e.preventDefault(); runCurrent(); }
		if (e.ctrlKey && e.shiftKey && e.key === 'Enter') { e.preventDefault(); runAll(); }
	}

	// ── Run group management ───────────────────────────────────────────────────
	function togglePin(id: string) {
		runs = runs.map((r) => r.id === id ? { ...r, pinned: !r.pinned } : r);
	}
	function closeRun(id: string) {
		runs = runs.filter((r) => r.id !== id);
		if (activeRunId === id) {
			activeRunId = runs[0]?.id ?? null;
			activeResultId = runs[0]?.results[0]?.id ?? null;
		}
	}
	function clearRuns() {
		runs = runs.filter((r) => r.pinned);
		activeRunId = runs[0]?.id ?? null;
		activeResultId = runs[0]?.results[0]?.id ?? null;
	}

	// 🔍 SEARCH: "goToPage" — navigate paginated table; driver-aware row-limit
	// CRITICAL for next agent:
	// 1) MSSQL: OFFSET/FETCH NEXT (requires ORDER BY; uses "ORDER BY (SELECT NULL)" as fallback)
	// 2) SQLite/Postgres/MySQL: LIMIT/OFFSET
	// 3) pgColSql is base query without any row cap — built in the expand-star effect
	function goToPage(page: number) {
		if (!pgColSql || pgTotalPages < 2 || page < 1 || page > pgTotalPages) return;
		pgPage = page;
		const offset = (page - 1) * pgPageSize;
		const driver = conn?.driver ?? 'sqlite';
		let s: string;
		if (driver === 'mssql') {
			// MSSQL pagination: OFFSET/FETCH NEXT requires an ORDER BY
			const baseWithOrder = /\bORDER\s+BY\b/i.test(pgColSql)
				? pgColSql
				: `${pgColSql}\nORDER BY (SELECT NULL)`;
			s = `${baseWithOrder}\nOFFSET ${offset} ROWS FETCH NEXT ${pgPageSize} ROWS ONLY;`;
		} else {
			s = offset === 0
				? `${pgColSql}\nLIMIT ${pgPageSize};`
				: `${pgColSql}\nLIMIT ${pgPageSize} OFFSET ${offset};`;
		}
		sql = s;
		if (textareaEl) textareaEl.value = s;
		execute([{ sql: s, label: pgTblName }]);
	}

	// ── Sort ──────────────────────────────────────────────────────────────────
	function toggleSort(col: string) {
		if (sortCol === col) { sortAsc = !sortAsc; } else { sortCol = col; sortAsc = true; }
	}

	// ── Copy utilities ─────────────────────────────────────────────────────────
	let copiedCell = $state<string | null>(null);
	function copyCell(val: unknown) {
		const s = val === null || val === undefined ? 'NULL' : String(val);
		navigator.clipboard.writeText(s).catch(() => {});
		copiedCell = s; setTimeout(() => (copiedCell = null), 1200);
	}
	function toCSV(r: ResultSet): string {
		const h = r.columns.join(',');
		const body = r.rows.map((row) =>
			r.columns.map((c) => {
				const v = String(row[c] ?? '');
				return v.includes(',') || v.includes('"') || v.includes('\n') ? `"${v.replace(/"/g, '""')}"` : v;
			}).join(',')
		).join('\n');
		return `${h}\n${body}`;
	}
	function copyCSV(r: ResultSet) { navigator.clipboard.writeText(toCSV(r)).catch(() => {}); }
	function copyJSON(r: ResultSet) { navigator.clipboard.writeText(JSON.stringify(r.rows, null, 2)).catch(() => {}); }

	// 🔍 SEARCH: "parseSelectCols" — extracts column names from SELECT clause of sql text
	// CRITICAL for next agent:
	// 1) Only parses first SELECT…FROM block; stops at FROM keyword
	// 2) Strips surrounding quotes (", ', `) from each column token
	// 3) "*" is excluded — right panel uses * checkbox separately
	function parseSelectCols(text: string): string[] {
		const m = text.match(/^\s*SELECT\s+([\s\S]+?)\s+FROM\b/i);
		if (!m) return [];
		return m[1]
			.split(',')
			.map((s) => s.trim().replace(/^["'`]|["'`]$/g, ''))
			.filter((s) => s && s !== '*');
	}

	// ── Right panel: column picker ────────────────────────────────────────────
	// 🔍 SEARCH: "right panel column picker" | "pushRightSelect"
	// CRITICAL for next agent:
	// 1) rightColAll=true → SELECT *; false → uses rightColSelected set
	// 2) pushRightSelect only fires when rightTableName is set
	// 3) Replaces entire sql state — user can then edit freely
	// 🔍 SEARCH: "table switch reload cols" — when table changes, reload cols from schemaMap instantly
	// CRITICAL for next agent:
	// 1) Must run BEFORE pushRightSelect is called so rightCols reflects new table
	// 2) Resets rightColAll=true and rightColSelected=empty on table switch
	// 3) cachedRightCols updated from schemaMap; falls back to current rightCols if not in schema
	$effect(() => {
		const tbl = rightTableName;
		if (!tbl) return;
		const schemaCols = schemaMap.get(tbl);
		if (schemaCols?.length) {
			cachedRightCols = schemaCols;
			// 🔍 SEARCH: "default col selection" — pre-select all cols individually (not *)
			rightColAll = false;
			rightColSelected = new Set(schemaCols);
		}
	});
	$effect(() => {
		if (!rightTableName && sql) {
			const tableName = extractPrimaryTableName(sql);
			if (tableName) rightTableName = tableName;
		}
	});
	function toggleRightAll() {
		// 🔍 SEARCH: "toggle * checkbox" — snapshot cols before pushRightSelect rewrites sql
		// CRITICAL for next agent: must snapshot BEFORE pushRightSelect or cachedRightCols loses cols
		if (!cachedRightCols.length && rightCols.length) cachedRightCols = [...rightCols];
		rightColAll = !rightColAll;
		if (rightColAll) {
			rightColSelected = new Set();
		} else {
			// Uncheck * → select all individual columns
			rightColSelected = new Set(rightCols);
		}
		pushRightSelect();
	}
	function toggleRightCol(col: string) {
		// 🔍 SEARCH: "toggleRightCol snapshot" — snapshot full col list before sql is rewritten
		// CRITICAL for next agent: cachedRightCols must be set BEFORE pushRightSelect rewrites sql
		if (!cachedRightCols.length && rightCols.length) cachedRightCols = [...rightCols];
		rightColAll = false;
		const s = new Set(rightColSelected);
		if (s.has(col)) { s.delete(col); } else { s.add(col); }
		rightColSelected = s;
		pushRightSelect();
	}
	// 🔍 SEARCH: "makePlurals" | "inferJoinTable" — heuristic FK table name resolution
	// CRITICAL for next agent:
	// 1) inferJoinTable strips trailing ID suffix (case-insensitive) then tries singular+plural against schemaMap
	// 2) Used to auto-detect join candidates from *ID column names
	// 3) Returns actual key from schemaMap (case-preserved) or null
	function makePlurals(word: string): string[] {
		const out = [word];
		if (/[sxz]$/i.test(word) || /[sc]h$/i.test(word)) {
			out.push(word + 'es');
		} else if (/[^aeiou]y$/i.test(word)) {
			out.push(word.slice(0, -1) + 'ies');
		} else if (/[^aeiou]o$/i.test(word)) {
			out.push(word + 'es', word + 's');
		} else {
			out.push(word + 's');
		}
		return out;
	}
	function inferJoinTable(col: string, map: Map<string, string[]>): string | null {
		const m = col.match(/^(.+?)(?:id|Id|ID|iD)$/i);
		if (!m) return null;
		const base = m[1];
		for (const candidate of makePlurals(base)) {
			for (const key of map.keys()) {
				if (key.toLowerCase() === candidate.toLowerCase()) return key;
			}
		}
		return null;
	}

	// 🔍 SEARCH: "joinCandidates derived" — FK-like columns in current table pointing to other DB tables
	// CRITICAL for next agent:
	// 1) Only columns ending in *ID (case-insensitive) and NOT equal to plain "id" are candidates
	// 2) inferJoinTable must match a table in schemaMap that is NOT the current table
	// 3) Used to drive Joins section UI and pushRightSelect JOIN clauses
	const joinCandidates = $derived.by(() => {
		if (!rightTableName || !schemaMap.size) return [];
		const cols = cachedRightCols.length ? cachedRightCols : rightCols;
		const result: Array<{ col: string; table: string }> = [];
		const seen = new Set<string>();
		for (const col of cols) {
			if (/^id$/i.test(col) || !/id$/i.test(col)) continue;
			const tbl = inferJoinTable(col, schemaMap);
			if (tbl && tbl !== rightTableName && !seen.has(tbl)) {
				seen.add(tbl);
				result.push({ col, table: tbl });
			}
		}
		return result;
	});

	// 🔍 SEARCH: "makeAlias" — builds short table alias per project alias rules
	// CRITICAL for next agent:
	// Rule 1: first letter if unique (users→u, roles→r)
	// Rule 2: first letter + next distinguishing consonant if collision (users→us, user_roles→ur)
	// Rule 3: snake_case → initials of each word (user_roles→ur, order_items→oi)
	// Rule 4: ignore common prefixes tbl_/app_/t_ before applying rules
	// Rule 5: max 3 letters; extend only on collision, never beyond 3
	// Rule 7: avoid reserved single letters a/t/s — skip them and try 2-letter form
	function makeAlias(table: string, used: Set<string>): string {
		const RESERVED = new Set(['a', 't', 's']);
		// Rule 4: strip common prefixes
		const stripped = table.replace(/^(?:tbl|app|t)_/, '');
		// Rule 3: if snake_case, use initials
		const parts = stripped.split('_').filter(Boolean);
		const initials = parts.map((p) => p[0].toLowerCase()).join('');
		// Candidates in priority order: initials, first-letter, 2-letter, 3-letter
		const candidates: string[] = [];
		if (initials.length >= 2) candidates.push(initials);
		const first = stripped[0].toLowerCase();
		if (!RESERVED.has(first)) candidates.push(first);
		// 2-letter: first + next consonant in the word
		const consonants = stripped.slice(1).replace(/[aeiou_]/gi, '');
		if (consonants[0]) candidates.push(first + consonants[0].toLowerCase());
		// 3-letter fallback
		if (consonants[1]) candidates.push(first + consonants[0].toLowerCase() + consonants[1].toLowerCase());
		// Last resort: t1/t2/t3 (only if all collide)
		for (let i = 1; i <= 9; i++) candidates.push(`t${i}`);
		for (const c of candidates) {
			if (!used.has(c)) { used.add(c); return c; }
		}
		return stripped.slice(0, 3); // unreachable in practice
	}

	// 🔍 SEARCH: "safeAlias" — sanitizes a column name for use as SQL alias (no hyphens/spaces)
	// CRITICAL for next agent: aliases must be valid SQL identifiers; quote if special chars remain after sanitize
	function safeAlias(prefix: string, col: string): string {
		const raw = `${prefix}_${col}`;
		// Replace hyphens/spaces/dots with underscore → produces valid unquoted identifier
		const clean = raw.replace(/[-.\s]+/g, '_');
		return /[^a-zA-Z0-9_]/.test(clean) ? `"${clean}"` : clean;
	}

	function pushRightSelect(append = false) {
		if (!rightTableName.trim()) return;
		// 🔍 SEARCH: "quote special col" | "alias join sql" — columns quoted + aliased when joins present
		// CRITICAL for next agent:
		// 1) When joins are checked: use makeAlias() for proper 1-2 letter aliases per rules
		// 2) Column AS aliases use safeAlias() — hyphens → underscores, never bare minus operator
		// 3) SELECT * only allowed when NO joins checked (avoids ambiguous column error)
		const activeJoins = [...joinSelections.entries()].filter(([, s]) => s.checked);
		const hasJoins = activeJoins.length > 0;
		const mainTable = rightTableName.trim();

		if (!hasJoins) {
			// 🔍 SEARCH: "quoteCol reserved" — quotes special chars AND reserved keywords
			const quoteCol = (c: string) => qi(c);
			// 🔍 SEARCH: "inline col join" — separator changes based on sqlInline toggle
			const colSep = sqlInline ? ', ' : ',\n    ';
			const colPrefix = sqlInline ? '' : '\n    ';
			const cols = rightColAll ? '*' : [...rightColSelected].map(quoteCol).join(colSep);
			if (!cols) return;
			const selectLine = sqlInline ? `SELECT ${cols}` : `SELECT${colPrefix}${cols}`;
			const q = `${selectLine}\nFROM ${qi(mainTable)}`;
			sql = append && sql ? sql + '\n\n' + q : q;
			return;
		}

		// Build alias map using makeAlias rules
		const aliasMap = new Map<string, string>();
		const usedAliases = new Set<string>();
		const allTables = [mainTable, ...activeJoins.map(([tbl]) => tbl)];
		for (const tbl of allTables) {
			aliasMap.set(tbl, makeAlias(tbl, usedAliases));
		}
		const mainAlias = aliasMap.get(mainTable)!;

		const quoteCol = (c: string) => qi(c);
		// 🔍 SEARCH: "inline col sep joins" — separator for join-path col list
		const colSep = sqlInline ? ', ' : ',\n    ';
		let colList: string;
		if (rightColAll) {
			colList = `${mainAlias}.*`;
		} else {
			colList = [...rightColSelected].map((c) => `${mainAlias}.${quoteCol(c)}`).join(colSep);
		}

		// Append one representative non-id col from each joined table
		// 🔍 SEARCH: "join col alias rule" — alias only when needed
		// CRITICAL for next agent:
		// 1) No alias if col name is clean (no special chars) AND no collision with already-used names
		// 2) Alias added when col name has special chars (hyphens/spaces) → clean it via safeAlias
		// 3) Alias added when col name already appears in colList (collision) → prefix with table name
		const usedColNames = new Set<string>(
			rightColAll ? [] : [...rightColSelected].map((c) => c.toLowerCase())
		);
		for (const [tbl] of activeJoins) {
			const joinAlias = aliasMap.get(tbl)!;
			const joinCols = schemaMap.get(tbl) ?? [];
			const nameCols = joinCols.filter((c) => !/^id$/i.test(c) && !/id$/i.test(c));
			const pick = nameCols[0] ?? joinCols.find((c) => !/^id$/i.test(c)) ?? joinCols[0];
			if (!pick) continue;
			const hasSpecial = /[^a-zA-Z0-9_]/.test(pick);
			const collision = usedColNames.has(pick.toLowerCase());
			let colExpr = `${joinAlias}.${quoteCol(pick)}`;
			if (hasSpecial) {
				// ugly source name → camelCase alias: "role-name" → roleName
				// 🔍 SEARCH: "camelCase alias" — hyphens/spaces/dots → camelCase, no table prefix
				const alias = pick
					.replace(/[-.\s]+(.)/g, (_, c: string) => c.toUpperCase())
					.replace(/[^a-zA-Z0-9_]/g, '');
				colExpr += ` AS ${alias}`;
			} else if (collision) {
				// name collision → prefix with table name
				colExpr += ` AS ${tbl}_${pick}`;
			}
			// else: clean name, no collision → no alias
			usedColNames.add(pick.toLowerCase());
			colList += `${sqlInline ? ', ' : ',\n    '}${colExpr}`;
		}

		// 🔍 SEARCH: "join ON clause" — ON uses joinAlias.id = mainAlias.fkCol
		// CRITICAL for next agent:
		// 1) ON always: joinTable.id = mainTable.fkCol (FK lives on main table side)
		// 2) onCol comes from joinCandidates (heuristic *ID column); falls back to 'id' if not found
		// 3) joinAlias.id assumes PK of joined table is always named "id" — works for this schema
		const selectLine = sqlInline ? `SELECT ${colList}` : `SELECT\n    ${colList}`;
		let q = `${selectLine}\nFROM ${qi(mainTable)} AS ${mainAlias}`;
		for (const [tbl, sel] of activeJoins) {
			const joinAlias = aliasMap.get(tbl)!;
			const cand = joinCandidates.find((c) => c.table === tbl);
			const onCol = cand ? cand.col : 'id';
			q += `\n${sel.type} ${qi(tbl)} AS ${joinAlias} ON ${joinAlias}.id = ${mainAlias}.${qi(onCol)}`;
		}
		sql = append && sql ? sql + '\n\n' + q : q;
	}

	// 🔍 SEARCH: "appendStmtBlock" | "stmt append" — appends INSERT/UPDATE/DELETE for current table to existing sql
	// CRITICAL for next agent:
	// 1) NEVER replaces sql — always appends after existing content
	// 2) Uses rightTableName as target table; falls back to last FROM in sql
	// 3) writeCols excludes 'id' column; uses schemaMap then cachedRightCols as fallback
	function appendStmtBlock(type: 'INSERT' | 'UPDATE' | 'DELETE') {
		const tbl = rightTableName.trim() || extractPrimaryTableName(sql) || '';
		if (!tbl) return;
		const allCols = schemaMap.get(tbl) ?? cachedRightCols;
		const qC = (c: string) => qi(c);
		const writeCols = allCols.filter((c) => !/^id$/i.test(c));
		let block = '';
		if (type === 'INSERT') {
			const cs = writeCols.map(qC).join(', ');
			const vs = writeCols.map((c) => `:${c.replace(/[^a-zA-Z0-9_]/g, '_')}`).join(', ');
			block = `-- INSERT\nINSERT INTO ${qi(tbl)} (${cs})\nVALUES (${vs});`;
		} else if (type === 'UPDATE') {
			const sets = writeCols.map((c) => `  ${qC(c)} = :${c.replace(/[^a-zA-Z0-9_]/g, '_')}`).join(',\n');
			block = `-- UPDATE\nUPDATE ${qi(tbl)}\nSET\n${sets}\nWHERE id = :id;`;
		} else if (type === 'DELETE') {
			block = `-- DELETE\nDELETE FROM ${qi(tbl)}\nWHERE id = :id;`;
		}
		if (block) sql = sql ? sql + '\n\n' + block : block;
	}

	// 🔍 SEARCH: "qi quoteIdent helper" — quotes table/column name if reserved keyword OR has special chars
	// CRITICAL for next agent: uses conn?.driver at call time so always driver-aware
	function qi(name: string): string {
		const driver = conn?.driver ?? 'sqlite';
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || isReservedKeyword(driver, name)) {
			return quoteIdentifier(driver, name);
		}
		return name;
	}

	// ── Drag-resize ───────────────────────────────────────────────────────────────────
	// 🔍 SEARCH: "drag divider resize" — pointer events on vertical + horizontal divider bars
	// CRITICAL for next agent:
	// 1) vDragging uses leftPanelEl rect for vertical editor/results split
	// 2) hDragging uses outer containerEl rect for left/right panel split
	// 3) Both release on onContainerUp (pointerup on outer div)
	function onVDividerDown(e: PointerEvent) {
		e.preventDefault();
		vDragging = true;
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	}
	function onHDividerDown(e: PointerEvent) {
		e.preventDefault();
		hDragging = true;
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	}
	function onContainerMove(e: PointerEvent) {
		if (vDragging && leftPanelEl) {
			const rect = leftPanelEl.getBoundingClientRect();
			const pct = ((e.clientY - rect.top) / rect.height) * 100;
			editorPct = Math.min(80, Math.max(10, pct));
		}
		if (hDragging && containerEl) {
			const rect = containerEl.getBoundingClientRect();
			const pct = ((e.clientX - rect.left) / rect.width) * 100;
			hSplitPct = Math.min(90, Math.max(40, pct));
		}
	}
	function onContainerUp() { vDragging = false; hDragging = false; }

	// ── Helpers ────────────────────────────────────────────────────────────────
	function fmt(ts: number) {
		return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}
</script>

<!-- 🔍 SEARCH: "WorkspaceQueryPanel root" -->
<div
	class="flex h-full overflow-hidden bg-base-100"
	bind:this={containerEl}
	onpointermove={onContainerMove}
	onpointerup={onContainerUp}
	role="presentation"
>
	<!-- ── Left panel: editor (top) + results (bottom) ─────────────────────── -->
	<div class="flex flex-col overflow-hidden shrink-0" style="width: {hSplitPct}%; min-width: 240px;" bind:this={leftPanelEl}>

	<!-- ── Editor (resizable) ─────────────────────────────────────────────── -->
	<div class="relative shrink-0 overflow-hidden" style="height: {editorPct}%">
		<textarea
			bind:this={textareaEl}
			bind:value={sql}
			onkeydown={handleKeydown}
			onscroll={(e) => { sqlScrollTop = e.currentTarget.scrollTop; }}
			class="w-full h-full resize-none bg-base-100 text-base-content font-mono text-sm p-3 border-0 focus:outline-none"
			placeholder=""
			spellcheck="false"
			autocomplete="off"
			autocapitalize="off"
			aria-label="SQL editor"
		></textarea>
		<!-- 🔍 SEARCH: "sql stmt copy buttons overlay" | "sql stmt delete button" — per-statement copy+delete icons -->
		<!-- CRITICAL for next agent:
		     1) pointer-events-none on wrapper so textarea stays clickable; pointer-events-auto on buttons only
		     2) top offset = stmt.top - sqlScrollTop tracks textarea scroll
		     3) sqlStmtCopied index drives Copied! tooltip; resets after 1200ms
		     4) delete: removes the statement block from sql by splitting on blank lines and rejoining -->
		{#if sqlStmtPositions.length > 0}
			<div class="absolute right-0 top-0 h-full overflow-hidden pointer-events-none" style="width: 4rem;">
				{#each sqlStmtPositions as stmtPos, i}
					<div class="absolute right-1 flex items-center gap-0.5 pointer-events-auto" style="top: {stmtPos.top - sqlScrollTop}px; line-height: 20px;">
						<button
							class="btn btn-ghost btn-xs px-1 opacity-40 hover:opacity-100 font-mono"
							title={sqlStmtCopied === i ? 'Copied!' : 'Copy statement'}
							onclick={() => {
								navigator.clipboard.writeText(stmtPos.stmt).catch(() => {});
								sqlStmtCopied = i;
								setTimeout(() => { if (sqlStmtCopied === i) sqlStmtCopied = null; }, 1200);
							}}
						>{sqlStmtCopied === i ? '✓' : '⎘'}</button>
						<button
							class="btn btn-ghost btn-xs px-1 opacity-30 hover:opacity-100 hover:text-error"
							title="Delete statement"
							onclick={() => {
								const blocks = sql.split(/\n\n+/);
								blocks.splice(i, 1);
								sql = blocks.join('\n\n');
							}}
						>✕</button>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<!-- ── Drag divider ──────────────────────────────────────────────────── -->
	<div
		class="h-1.5 shrink-0 bg-base-300 hover:bg-primary/30 cursor-row-resize select-none flex items-center justify-center"
		onpointerdown={onVDividerDown}
		role="separator"
		aria-orientation="horizontal"
		aria-label="Resize editor/results"
		title="Drag to resize"
	>
		<div class="w-8 h-0.5 rounded-full bg-base-content/20"></div>
	</div>

	<!-- ── Results panel ─────────────────────────────────────────────────── -->
	<div class="flex-1 flex flex-col overflow-hidden">

		{#if runs.length === 0 && !running}
			<!-- Empty state -->
			<div class="flex-1 flex items-center justify-center text-xs text-base-content/30 italic select-none">
				Run a query to see results here
			</div>
		{:else}
			<!-- Run group tabs -->
			<!-- 🔍 SEARCH: "run group tab bar" — each past run is a tab; active = expanded below -->
			<div class="flex items-center gap-0.5 px-2 py-1 border-b border-base-300 bg-base-200 shrink-0 overflow-x-auto">
				{#each runs as run}
					<div class="flex items-center gap-0 shrink-0">
						<button
							class="btn btn-xs gap-1 rounded-full px-2.5 {activeRunId === run.id ? 'btn-primary' : 'btn-ghost opacity-50 hover:opacity-100'}"
							onclick={() => { activeRunId = run.id; activeResultId = run.results[0]?.id ?? 'messages'; }}
							title="Run #{run.runNum} at {fmt(run.ranAt)}"
						>
							{#if run.pinned}<span class="text-warning">📌</span>{/if}
							Run #{run.runNum} <span class="opacity-60 text-[10px]">{fmt(run.ranAt)}</span>
						</button>
						<button
							class="btn btn-xs btn-ghost opacity-0 group-hover:opacity-100 hover:opacity-100 px-1 -ml-1"
							onclick={() => closeRun(run.id)}
							title="Close run"
							aria-label="Close"
						>×</button>
					</div>
				{/each}
				<div class="flex-1"></div>
				<!-- View mode toggle + clear -->
				<button
					class="btn btn-xs btn-ghost opacity-50 hover:opacity-100 shrink-0"
					onclick={() => (viewMode = viewMode === 'tabs' ? 'stacked' : 'tabs')}
					title="Toggle Tabs / Stacked view"
				>{viewMode === 'tabs' ? '⊟ Stacked' : '⊞ Tabs'}</button>
				<button
					class="btn btn-xs btn-ghost opacity-40 hover:opacity-80 text-error shrink-0"
					onclick={clearRuns}
					title="Clear all unpinned results"
				>Clear</button>
			</div>

			{#if activeRun}
				{#if viewMode === 'tabs'}
					<!-- ── Tabs mode ─────────────────────────────────────────── -->
					<!-- Result sub-tabs: one per ResultSet + Messages + History -->
					<div class="flex items-center gap-0.5 px-2 py-1 border-b border-base-300 bg-base-200 shrink-0 overflow-x-auto">
						{#each activeRun.results as rs}
							<button
								class="btn btn-xs rounded-full px-2.5 shrink-0 {activeResultId === rs.id ? 'btn-secondary' : 'btn-ghost opacity-60 hover:opacity-100'}"
								onclick={() => (activeResultId = rs.id)}
								title={rs.sql}
							>
								{#if rs.error}<span class="text-error mr-0.5">⚠</span>{/if}
								{rs.label}
								<span class="opacity-40 text-[10px] ml-0.5">
									{rs.error ? 'ERR' : rs.affected !== null ? `${rs.affected}↑` : rs.rowCount}
								</span>
							</button>
						{/each}
						<button
							class="btn btn-xs rounded-full px-2.5 shrink-0 {activeResultId === 'messages' ? 'btn-secondary' : 'btn-ghost opacity-60 hover:opacity-100'}"
							onclick={() => (activeResultId = 'messages')}
						>Messages</button>
						<button
							class="btn btn-xs rounded-full px-2.5 shrink-0 {activeResultId === 'history' ? 'btn-secondary' : 'btn-ghost opacity-60 hover:opacity-100'}"
							onclick={() => (activeResultId = 'history')}
						>History</button>
						<div class="flex-1"></div>
						<!-- Pin toggle for active run -->
						<button
							class="btn btn-xs btn-ghost opacity-40 hover:opacity-80 shrink-0"
							onclick={() => togglePin(activeRun.id)}
							title={activeRun.pinned ? 'Unpin run' : 'Pin run (survives Clear)'}
						>{activeRun.pinned ? '📌' : '📍'}</button>
					</div>

					<!-- Tab content -->
					<div class="flex-1 overflow-hidden flex flex-col">
						{#if activeResultId === 'messages'}
							<!-- Messages panel -->
							<div class="flex-1 overflow-auto p-3 space-y-1 font-mono text-xs">
								{#each activeRun.messages as msg, i}
									<div class="flex gap-2 items-start">
										<span class="opacity-40 select-none shrink-0">{i + 1}.</span>
										<span class:text-error={msg.includes('ERROR')}>{msg}</span>
									</div>
								{/each}
								{#if activeRun.messages.length === 0}
									<span class="opacity-30 italic">No messages.</span>
								{/if}
							</div>
						{:else if activeResultId === 'history'}
							<!-- History panel -->
							<div class="flex-1 overflow-auto p-2">
								<div class="flex items-center gap-2 mb-2 px-1">
									<span class="text-xs opacity-50">Last {history.length} queries</span>
									<button class="btn btn-xs btn-ghost opacity-40 ml-auto" onclick={() => { history = []; saveHistory([]); }}>Clear</button>
								</div>
								{#each history as entry}
									<button
										class="w-full text-left px-2 py-1.5 rounded hover:bg-base-200 font-mono text-xs mb-0.5 block"
										onclick={() => { sql = entry.sql; textareaEl?.focus(); }}
										title="Click to load"
									>
										<div class="flex items-center gap-2 mb-0.5">
											<span class="opacity-40 text-[10px] shrink-0">{fmt(entry.ranAt)}</span>
											{#if entry.error}
												<span class="badge badge-error badge-xs">ERR</span>
											{:else}
												<span class="opacity-40 text-[10px]">{entry.rowCount} rows</span>
											{/if}
										</div>
										<div class="truncate opacity-70">{entry.sql}</div>
									</button>
								{/each}
								{#if history.length === 0}
									<p class="text-xs opacity-30 italic p-2">No history yet.</p>
								{/if}
							</div>
						{:else if activeResult}
							<!-- Data grid or DML result -->
							{#if activeResult.error}
								<div class="p-4 flex-1">
									<div class="alert alert-error text-xs font-mono">{activeResult.error}</div>
									<pre class="mt-2 text-xs opacity-60 font-mono">{activeResult.sql}</pre>
								</div>
							{:else if activeResult.affected !== null}
								<!-- DML affected-rows result -->
								<div class="flex-1 flex flex-col items-center justify-center gap-2 text-sm opacity-60">
									<span class="text-2xl font-bold text-success">{activeResult.affected}</span>
									<span>row{activeResult.affected !== 1 ? 's' : ''} affected</span>
									<span class="text-xs opacity-40">{activeResult.durationMs}ms</span>
								</div>
							{:else if activeResult.rows.length === 0}
								<div class="flex-1 flex items-center justify-center text-xs opacity-40 italic">
									Query returned 0 rows
								</div>
							{:else}
								<!-- SELECT grid -->
								<div class="flex-1 overflow-auto">
									<table class="table table-xs table-pin-rows w-full">
										<thead>
											<tr>
												{#each activeResult.columns as col}
													<th
														class="bg-base-300 text-base-content/70 font-mono text-xs whitespace-nowrap cursor-pointer select-none hover:bg-base-content/10"
														onclick={() => toggleSort(col)}
														title="Sort by {col}"
													>
														{col}
														{#if sortCol === col}
															<span class="ml-0.5 opacity-60">{sortAsc ? '▲' : '▼'}</span>
														{/if}
													</th>
												{/each}
											</tr>
										</thead>
										<tbody>
											{#each sortedRows as row, i}
												<tr class:bg-base-200={i % 2 === 1}>
													{#each activeResult.columns as col}
														<!-- svelte-ignore a11y_click_events_have_key_events -->
														<!-- svelte-ignore a11y_no_static_element_interactions -->
														<td
															class="font-mono text-xs whitespace-nowrap max-w-[220px] overflow-hidden text-ellipsis cursor-pointer hover:bg-primary/10"
															onclick={() => copyCell(row[col])}
															title={String(row[col] ?? 'NULL')}
														><span class={row[col] === null ? 'opacity-30 italic' : undefined}>{row[col] ?? 'NULL'}</span></td>
													{/each}
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
								<!-- Grid footer -->
								<div class="flex items-center gap-3 px-3 py-1 border-t border-base-300 bg-base-200 text-xs opacity-60 shrink-0">
									<span>{activeResult.rowCount} row{activeResult.rowCount !== 1 ? 's' : ''}</span>
									<span>·</span>
									<span>{activeResult.durationMs}ms</span>
									{#if pgTotalPages > 1}<span>·</span><span>{pgTotalRows} total</span>{/if}
									<div class="flex-1"></div>
									<button class="btn btn-ghost btn-xs" onclick={() => copyCSV(activeResult!)} title="Copy as CSV">CSV</button>
									<button class="btn btn-ghost btn-xs" onclick={() => copyJSON(activeResult!)} title="Copy as JSON">JSON</button>
								</div>
								<!-- 🔍 SEARCH: "pagination bar" — shown when pgTotalPages > 1 (table > 200 rows) -->
								{#if pgTotalPages > 1}
									{@const pageStart = Math.max(1, pgPage - 2)}
									{@const pageEnd   = Math.min(pgTotalPages, pageStart + 4)}
									<div class="flex items-center gap-1 px-3 py-1.5 border-t border-base-300 bg-base-100 shrink-0">
										<button class="btn btn-ghost btn-xs px-1.5" disabled={pgPage <= 1} onclick={() => goToPage(pgPage - 1)}>‹</button>
										{#each { length: pageEnd - pageStart + 1 } as _, i}
											{@const p = pageStart + i}
											<button class="btn btn-xs px-2 {p === pgPage ? 'btn-primary' : 'btn-ghost'}" onclick={() => goToPage(p)}>{p}</button>
										{/each}
										<button class="btn btn-ghost btn-xs px-1.5" disabled={pgPage >= pgTotalPages} onclick={() => goToPage(pgPage + 1)}>›</button>
										<span class="text-xs opacity-40 ml-1">{pgPage} / {pgTotalPages}</span>
									</div>
								{/if}
							{/if}
						{/if}
					</div>

				{:else}
					<!-- ── Stacked mode ──────────────────────────────────────── -->
					<div class="flex-1 overflow-auto p-3 space-y-4">
						{#each activeRun.results as rs}
							<div class="border border-base-300 rounded-lg overflow-hidden">
								<!-- Stacked card header -->
								<div class="flex items-center gap-2 px-3 py-1.5 bg-base-200 border-b border-base-300 text-xs">
									<span class="font-semibold">{rs.label}</span>
									{#if rs.error}
										<span class="badge badge-error badge-xs">ERROR</span>
									{:else if rs.affected !== null}
										<span class="badge badge-info badge-xs">{rs.affected} affected</span>
									{:else}
										<span class="opacity-50">{rs.rowCount} rows · {rs.durationMs}ms</span>
									{/if}
									<div class="flex-1"></div>
									{#if !rs.error && rs.affected === null}
										<button class="btn btn-ghost btn-xs opacity-60" onclick={() => copyCSV(rs)}>CSV</button>
										<button class="btn btn-ghost btn-xs opacity-60" onclick={() => copyJSON(rs)}>JSON</button>
									{/if}
								</div>
								<!-- Stacked card body -->
								{#if rs.error}
									<div class="p-3 font-mono text-xs text-error">{rs.error}</div>
								{:else if rs.affected !== null}
									<div class="p-4 text-center text-sm opacity-60">
										<span class="text-xl font-bold text-success">{rs.affected}</span> row{rs.affected !== 1 ? 's' : ''} affected
									</div>
								{:else if rs.rows.length === 0}
									<div class="p-3 text-xs opacity-40 italic">0 rows returned</div>
								{:else}
									<div class="overflow-auto max-h-64">
										<table class="table table-xs w-full">
											<thead>
												<tr>
													{#each rs.columns as col}
														<th class="bg-base-300 font-mono text-xs whitespace-nowrap">{col}</th>
													{/each}
												</tr>
											</thead>
											<tbody>
												{#each rs.rows as row, i}
													<tr class:bg-base-200={i % 2 === 1}>
														{#each rs.columns as col}
															<td class="font-mono text-xs whitespace-nowrap max-w-[180px] overflow-hidden text-ellipsis">{row[col] ?? 'NULL'}</td>
														{/each}
													</tr>
												{/each}
											</tbody>
										</table>
									</div>
								{/if}
							</div>
						{/each}
						<!-- Stacked messages -->
						{#if activeRun.messages.length > 0}
							<div class="border border-base-300 rounded-lg overflow-hidden">
								<div class="px-3 py-1.5 bg-base-200 border-b border-base-300 text-xs font-semibold">Messages</div>
								<div class="p-3 space-y-1 font-mono text-xs">
									{#each activeRun.messages as msg, i}
										<div class="flex gap-2">
											<span class="opacity-40">{i + 1}.</span>
											<span class:text-error={msg.includes('ERROR')}>{msg}</span>
										</div>
									{/each}
								</div>
							</div>
						{/if}
					</div>
				{/if}
			{/if}
		{/if}

	</div>
	</div><!-- end left panel -->

	<!-- ── Horizontal drag divider ───────────────────────────────────────── -->
	<div
		class="w-1.5 shrink-0 bg-base-300 hover:bg-primary/30 cursor-col-resize select-none flex items-center justify-center"
		onpointerdown={onHDividerDown}
		role="separator"
		aria-orientation="vertical"
		aria-label="Resize panels"
		title="Drag to resize"
	>
		<div class="h-8 w-0.5 rounded-full bg-base-content/20"></div>
	</div>

	<!-- ── Right panel: column picker ─────────────────────────────────────── -->
	<!-- 🔍 SEARCH: "right panel column picker" | "query right panel" -->
	<!-- CRITICAL for next agent:
	     1) rightCols populated from activeResult.columns after first SELECT run
	     2) * checked → SELECT *; unchecked → SELECT all cols individually (quoted if special chars)
	     3) knownTables derived from history; clicking table row sets rightTableName
	     4) Clicking table name link in header loads SELECT * FROM table LIMIT 100 -->
	<div class="flex-1 flex flex-col overflow-hidden min-w-[140px] border-l border-base-300">
		<!-- Row1: statement type selector -->
		<!-- 🔍 SEARCH: "stmt type selector" | "right panel header" — SELECT/INSERT/UPDATE/DELETE picker -->
		<!-- CRITICAL for next agent:
		     1) SELECT does nothing (sql already has SELECT from column picker)
		     2) INSERT/UPDATE/DELETE call appendStmtBlock — APPENDS, never replaces
		     3) Table switch also appends, never replaces -->
		<div class="px-2 py-1.5 bg-base-200 border-b border-base-300 shrink-0 flex items-center gap-1.5">
			<select
				class="select select-xs select-bordered flex-1 font-mono"
				value={rightStmtType}
				onchange={(e) => {
					const t = (e.currentTarget as HTMLSelectElement).value as typeof rightStmtType;
					rightStmtType = t;
					if (t !== 'SELECT') appendStmtBlock(t);
				}}
			>
				<option value="SELECT">SELECT</option>
				<option value="INSERT">INSERT</option>
				<option value="UPDATE">UPDATE</option>
				<option value="DELETE">DELETE</option>
			</select>
			<!-- 🔍 SEARCH: "inline toggle btn" — switches col list between multi-line and single-line -->
			<button
				class="btn btn-xs btn-ghost px-1.5 font-mono opacity-60 hover:opacity-100 {sqlInline ? 'btn-active' : ''}"
				title={sqlInline ? 'Switch to multi-line columns' : 'Switch to single-line columns'}
				onclick={() => { sqlInline = !sqlInline; pushRightSelect(); }}
				aria-label="Toggle inline columns"
			>⇔</button>
		</div>
		<!-- Row2: table dropdown only (no separate text input below) -->
		<!-- 🔍 SEARCH: "table dropdown row2" — dropdown only; typing handled by browser's native select search -->
		<!-- CRITICAL for next agent:
		     1) select onchange sets rightTableName and calls pushRightSelect
		     2) No separate text input — removed to avoid duplicate display of table name
		     3) When no knownTables yet, show plain input for manual entry -->
		<div class="px-2 py-1.5 border-b border-base-300 shrink-0">
			{#if knownTables.length > 0}
				<select
					class="select select-xs select-bordered w-full font-mono"
					value={rightTableName}
					onchange={(e) => {
						// 🔍 SEARCH: "table switch onchange" — reset column selection to * when user picks new table
						// CRITICAL for next agent:
						// 1) Pre-select all individual cols (not *) BEFORE pushRightSelect
						// 2) cachedRightCols reset to schemaMap cols (or []) so old cols don't leak into new SELECT
						// 3) joinSelections reset so previous table's joins don't carry over
						const newTable = (e.currentTarget as HTMLSelectElement).value;
						const newCols = schemaMap.get(newTable) ?? [];
						cachedRightCols = newCols;
						// 🔍 SEARCH: "table switch append" — append new SELECT, never replace existing sql
						rightColAll = false;
						rightColSelected = new Set(newCols);
						joinSelections = new Map();
						rightStmtType = 'SELECT';
						rightTableName = newTable;
						pushRightSelect(true);
					}}
				>
					<option value="">— table —</option>
					{#each knownTables as tbl}
						<option value={tbl}>{tbl}</option>
					{/each}
				</select>
			{:else}
				<input
					class="input input-xs input-bordered w-full font-mono"
					type="text"
					placeholder="table name…"
					bind:value={rightTableName}
					oninput={() => pushRightSelect()}
				/>
			{/if}
		</div>
		<!-- Column checkboxes — all columns always shown, checked = included in SELECT -->
		<div class="flex-1 overflow-y-auto py-0.5">
			{#if rightCols.length > 0}
				<!-- * all columns -->
				<label class="flex items-center gap-2 px-2 py-1 hover:bg-base-200 cursor-pointer select-none w-full">
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={rightColAll}
						onchange={toggleRightAll}
					/>
					<span class="font-mono text-xs font-bold">*</span>
				</label>
				<!-- Individual columns — always shown, never hidden when unchecked -->
				{#each rightCols as col}
					<label class="flex items-center gap-2 px-2 py-1 hover:bg-base-200 cursor-pointer select-none w-full">
						<input
							type="checkbox"
							class="checkbox checkbox-xs"
							checked={!rightColAll && rightColSelected.has(col)}
							onchange={() => toggleRightCol(col)}
						/>
						<span class="font-mono text-xs truncate">{col}</span>
					</label>
				{/each}
			{:else}
				<p class="text-xs opacity-30 italic px-2 pt-4 text-center">Run a SELECT<br/>to see columns</p>
			{/if}
			<!-- 🔍 SEARCH: "joins section" — FK-heuristic join candidates shown below column list -->
			<!-- CRITICAL for next agent:
			     1) joinCandidates derived from *ID columns in current table matched against schemaMap
			     2) Checkbox enables join; type select changes INNER/LEFT/etc.
			     3) pushRightSelect appends JOIN clause when checked=true -->
			{#if joinCandidates.length > 0}
				<div class="border-t border-base-300 mt-1">
					<div class="px-2 py-1 text-xs font-medium opacity-50">Joins</div>
					{#each joinCandidates as cand}
						{@const sel = joinSelections.get(cand.table) ?? { checked: false, type: 'LEFT JOIN' }}
						<div class="flex flex-col px-2 py-0.5 gap-1">
							<label class="flex items-center gap-2 cursor-pointer select-none hover:bg-base-200 rounded py-0.5">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={sel.checked}
									onchange={() => {
										const s = new Map(joinSelections);
										const cur = s.get(cand.table) ?? { checked: false, type: 'LEFT JOIN' };
										s.set(cand.table, { ...cur, checked: !cur.checked });
										joinSelections = s;
										pushRightSelect();
									}}
								/>
								<span class="font-mono text-xs">{cand.table}</span>
								<span class="text-xs opacity-40 font-mono">← {cand.col}</span>
							</label>
							{#if sel.checked}
								<select
									class="select select-xs select-bordered w-full font-mono ml-4"
									value={sel.type}
									onchange={(e) => {
										const s = new Map(joinSelections);
										const cur = s.get(cand.table) ?? { checked: true, type: 'LEFT JOIN' };
										s.set(cand.table, { ...cur, type: (e.currentTarget as HTMLSelectElement).value });
										joinSelections = s;
										pushRightSelect();
									}}
								>
									<option>INNER JOIN</option>
									<option>LEFT JOIN</option>
									<option>RIGHT JOIN</option>
									<option>FULL OUTER JOIN</option>
									<option>CROSS JOIN</option>
								</select>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</div>
</div>
