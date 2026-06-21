<!--
FILE: src/lib/db1hub/workspace/WorkspaceDDLPanel.svelte
PURPOSE: P2 tab — SQL statements for a table: CREATE, SELECT, SELECT+JOIN, INSERT, UPDATE, DELETE, TRUNCATE.
         Loads DDL from sqlite_master; generates DML from schema column metadata.
-->
<script lang="ts">
	// 🔍 SEARCH: "workspace ddl panel"
	// CRITICAL for next agent:
	// 1) SQLite: CREATE DDL from sqlite_master; FK from PRAGMA foreign_key_list
	// 2) MSSQL: CREATE DDL reconstructed from db_schema columns; view DDL from sys.sql_modules; FK from sys.foreign_keys
	// 3) Quoting: SQLite uses "double-quote"; MSSQL uses [brackets]
	// 4) DML statements (SELECT/INSERT/UPDATE/DELETE) generated client-side from schema columns
	// 5) activeSnippet controls which block is displayed; all blocks stored in `snippets`
	import { safeInvoke } from '../system/ipc';
	import { openTab } from '../stores/workspace.store';
	import { isReservedKeyword } from '../types/db-reserved-keywords';
	import type { BackendSchemaObject, BackendSchemaColumn, WorkspaceTabId } from '../types/db1hub.types';

	interface Props { dbId: string; objectName: string; objectKind: string; driver?: string; databaseContext?: string; sqlSchema?: string; onClose?: () => void; }
	let { dbId, objectName, objectKind, driver = 'sqlite', databaseContext = '', sqlSchema = '', onClose }: Props = $props();

	interface FkRow { table: string; from: string; to: string; }
	interface Snippet { id: string; label: string; sql: string; }

	let snippets   = $state<Snippet[]>([]);
	let activeId   = $state('create');
	let loading    = $state(false);
	let error      = $state<string | null>(null);
	let copied     = $state(false);
	// 🔍 SEARCH: "copiedId" — per-pill copy feedback; null = no tooltip shown
	let copiedId   = $state<string | null>(null);
	// 🔍 SEARCH: "ddl stmt copy overlay" | "ddlScrollTop" — scroll sync for per-statement copy buttons
	// CRITICAL for next agent: ddlScrollTop mirrors scroll container so copy buttons track line positions
	let ddlScrollTop  = $state(0);
	let ddlStmtCopied = $state<number | null>(null);

	let activeSnippet = $derived(snippets.find((s) => s.id === activeId) ?? snippets[0] ?? null);

	// 🔍 SEARCH: "ensure MSSQL ddl context" — DDL/DML generators query sys.* and OBJECT_ID(name), so live DB matters
	// CRITICAL for next agent:
	// 1) Multi-DB MSSQL tree tabs carry databaseContext=DB name via objectSchema
	// 2) Without USE [db], OBJECT_ID(N'Company') can resolve in master and return nothing
	// 3) Safe no-op for SQLite and other drivers
	async function ensureMssqlDatabaseContext(): Promise<void> {
		const db = databaseContext.trim();
		if (driver !== 'mssql' || !db) return;
		await safeInvoke<string | null>('mssql_use_database', { connectionId: dbId, database: db }, () => null);
	}

	// 🔍 SEARCH: "ddlStmtPositions" — parse activeSnippet.sql into statement blocks with Y offset per statement
	// CRITICAL for next agent:
	// 1) lineH=20 matches text-xs leading-relaxed (12px * 1.625 ≈ 20px)
	// 2) padT=24: 12px from outer div p-3 + 12px from pre p-3
	// 3) Blank lines act as delimiters between statements
	const ddlStmtPositions = $derived.by(() => {
		const raw = activeSnippet?.sql ?? '';
		if (!raw.trim()) return [];
		const lineH = 20;
		const padT  = 24;
		const lines = raw.split('\n');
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

	$effect(() => {
		const id = dbId;
		const name = objectName;
		if (!id || !name) return;
		void load(id, name);
	});

	// 🔍 SEARCH: "ddl load all snippets" | "driver-aware ddl loader" — fetches DDL + schema + FK list, builds all snippets
	// CRITICAL for next agent:
	// 1) SQLite: sqlite_master for CREATE DDL, PRAGMA foreign_key_list for FKs
	// 2) MSSQL: sys.sql_modules for view DDL, reconstruct table DDL from schema columns, sys.foreign_keys for FKs
	async function load(id: string, name: string) {
		await ensureMssqlDatabaseContext();
		loading = true;
		error = null;
		snippets = [];

		const isMssql = driver === 'mssql';
		const objectSchema = sqlSchema.trim();
		type QueryResult = { columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null;

		// 🔍 SEARCH: "driver quote helper ddl panel" — bracket for MSSQL, double-quote for SQLite
		const q  = isMssql
			? (s: string) => `[${s.replace(/]/g, ']]')}]`
			: (s: string) => `"${s.replace(/"/g, '""')}"`;
		const SAFE_ID = isMssql ? /^[A-Za-z_][A-Za-z0-9_@$#]*$/ : /^[A-Za-z_][A-Za-z0-9_]*$/;
		// 🔍 SEARCH: "qs reserved keyword quote" — also quotes reserved words (e.g. select, order, update)
		const qs = (s: string) => (SAFE_ID.test(s) && !isReservedKeyword(driver, s)) ? s : q(s);

		const isView = objectKind === 'view';
		const schemaRaw = await safeInvoke<BackendSchemaObject[] | null>('db_schema', { connectionId: id }, () => null);

		let ddlRaw:  QueryResult = null;
		let fkRaw:   QueryResult = null;
		let fallbackObj: BackendSchemaObject | null = null;

		if (isMssql) {
			// 🔍 SEARCH: "mssql ddl fetch" — view DDL from sys.sql_modules; table DDL reconstructed
			const escName = name.replace(/'/g, "''");
			const escSchema = objectSchema.replace(/'/g, "''");
			const objectFilter = objectSchema
				? `o.name = N'${escName}' AND SCHEMA_NAME(o.schema_id) = N'${escSchema}'`
				: `o.name = N'${escName}'`;
			// 🔍 SEARCH: "mssql object_id quoted path" | "quoted objectIdExpr" — OBJECT_ID needs bracketed names for special-character objects like [table-1]
			// CRITICAL for next agent:
			// 1) objectIdExpr is for OBJECT_ID(N'...') only, so quote the identifier parts first.
			// 2) This keeps FK lookup working for names with hyphens/spaces.
			// 3) Do-not-break rule: still use plain sys.objects filtering by o.name + schema_id above.
			const objectIdExpr = objectSchema
				? `${q(objectSchema)}.${q(name)}`
				: q(name);
			const objectIdLiteral = objectIdExpr.replace(/'/g, "''");
			[ddlRaw, fkRaw] = await Promise.all([
				isView
					? safeInvoke<QueryResult>('db_query', {
						connectionId: id,
						sql: `SELECT sm.definition FROM sys.sql_modules sm JOIN sys.objects o ON sm.object_id = o.object_id WHERE ${objectFilter}`,
					}, () => null)
					: Promise.resolve<QueryResult>(null),
				// 🔍 SEARCH: "mssql fk fetch" — sys.foreign_keys + sys.foreign_key_columns
				safeInvoke<QueryResult>('db_query', {
					connectionId: id,
					sql: `SELECT COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS [from], OBJECT_NAME(fk.referenced_object_id) AS [table], COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS [to] FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id WHERE fk.parent_object_id = OBJECT_ID(N'${objectIdLiteral}')`,
				}, () => null),
			]);

			const schemaObj = schemaRaw?.find((o) => o.name === name && (!objectSchema || o.obj_schema === objectSchema));
			if (!isView && !schemaObj?.columns?.length) {
				// 🔍 SEARCH: "mssql ddl fallback columns" — direct INFORMATION_SCHEMA read when freshly created table is not yet present in db_schema snapshot
				// CRITICAL for next agent:
				// 1) This fixes the false `-- DDL not available` state right after CREATE TABLE.
				// 2) Prefer db_schema when it has the object; fallback is MSSQL-only and table-only.
				const whereSql = objectSchema
					? `c.TABLE_NAME = N'${escName}' AND c.TABLE_SCHEMA = N'${escSchema}'`
					: `c.TABLE_NAME = N'${escName}'`;
				const colRaw = await safeInvoke<QueryResult>('db_query', {
					connectionId: id,
					sql: `SELECT c.COLUMN_NAME AS [name], c.DATA_TYPE AS [data_type], CASE c.IS_NULLABLE WHEN 'YES' THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS [nullable], CASE WHEN kcu.COLUMN_NAME IS NOT NULL THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS [is_primary] FROM INFORMATION_SCHEMA.COLUMNS c LEFT JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON kcu.TABLE_SCHEMA = c.TABLE_SCHEMA AND kcu.TABLE_NAME = c.TABLE_NAME AND kcu.COLUMN_NAME = c.COLUMN_NAME AND EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc WHERE tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY') WHERE ${whereSql} ORDER BY c.ORDINAL_POSITION`,
				}, () => null);
				const colRows = (colRaw?.rows ?? []).map((r) => ({
					name: String(r['name'] ?? r['NAME'] ?? ''),
					data_type: String(r['data_type'] ?? r['DATA_TYPE'] ?? ''),
					nullable: Boolean(r['nullable'] ?? r['NULLABLE'] ?? false),
					is_primary: Boolean(r['is_primary'] ?? r['IS_PRIMARY'] ?? false),
					is_identity: false,
				})).filter((c) => c.name);
				if (colRows.length > 0) {
					fallbackObj = {
						schema: databaseContext.trim() || '',
						obj_schema: objectSchema || 'dbo',
						name,
						kind: 'table',
						columns: colRows,
						indexes: [],
						triggers: [],
					};
				}
			}
		} else {
			// 🔍 SEARCH: "sqlite ddl fetch" — sqlite_master + PRAGMA foreign_key_list
			[ddlRaw, fkRaw] = await Promise.all([
				safeInvoke<QueryResult>('db_query', {
					connectionId: id,
					sql: `SELECT sql FROM sqlite_master WHERE name = '${name.replace(/'/g, "''")}' LIMIT 1`,
				}, () => null),
				safeInvoke<QueryResult>('db_query', {
					connectionId: id,
					sql: `PRAGMA foreign_key_list("${name.replace(/"/g, '""')}")`,
				}, () => null),
			]);
		}

		// ── DDL string ──────────────────────────────────────────────
		let createSql = '';
		const obj0 = schemaRaw?.find((o) => o.name === name && (!isMssql || !objectSchema || o.obj_schema === objectSchema)) ?? fallbackObj;

		if (isView) {
			// 🔍 SEARCH: "view ddl" — raw DDL from source (sqlite_master or sys.sql_modules)
			const sqlVal = ddlRaw?.rows?.[0]?.sql ?? ddlRaw?.rows?.[0]?.SQL ?? ddlRaw?.rows?.[0]?.definition;
			createSql = (sqlVal && typeof sqlVal === 'string')
				? sqlVal
				: `-- DDL not available for view "${name}"`;
		} else if (obj0?.columns?.length) {
			// 🔍 SEARCH: "build CREATE from columns" — reconstruct CREATE TABLE for all drivers
			const pkCols0  = obj0.columns.filter((c) => c.is_primary);
			const singlePk = pkCols0.length === 1;
			const useInlineMssqlPk = isMssql && singlePk;
			const coldefs  = obj0.columns.map((c) => {
				let def = `    ${qs(c.name)} ${c.data_type.toUpperCase()}`;
				if (isMssql) {
					def += c.nullable ? ' NULL' : ' NOT NULL';
					if (useInlineMssqlPk && c.is_primary) def += ' PRIMARY KEY';
				} else if (singlePk && c.is_primary) {
					def += ' PRIMARY KEY';
				} else if (!c.nullable) {
					def += ' NOT NULL';
				}
				return def;
			});
			if (isMssql && !useInlineMssqlPk && pkCols0.length > 1) {
				coldefs.push(`    PRIMARY KEY (${pkCols0.map((c) => qs(c.name)).join(', ')})`);
			} else if (!singlePk && pkCols0.length > 0) {
				coldefs.push(`    PRIMARY KEY (${pkCols0.map((c) => qs(c.name)).join(', ')})`);
			}
			const schemaPrefix = isMssql ? `${qs(obj0.obj_schema || objectSchema || 'dbo')}.` : '';
			createSql = isMssql
				? `CREATE TABLE ${schemaPrefix}${qs(name)} (\n${coldefs.join(',\n')}\n);`
				: `CREATE TABLE IF NOT EXISTS ${schemaPrefix}${qs(name)} (\n${coldefs.join(',\n')}\n);`;
		} else {
			const sqlVal = ddlRaw?.rows?.[0]?.sql ?? ddlRaw?.rows?.[0]?.SQL;
			// 🔍 SEARCH: "raw ddl if not exists" — patch sqlite_master DDL to include IF NOT EXISTS
			const rawSql = (sqlVal && typeof sqlVal === 'string') ? sqlVal : `-- DDL not available for "${name}"`;
			createSql = rawSql.replace(/^(CREATE\s+TABLE\s+)(?!IF\s+NOT\s+EXISTS\s)/i, '$1IF NOT EXISTS ');
		}

		// ── Column list ─────────────────────────────────────────────
		const obj = schemaRaw?.find((o) => o.name === name && (!isMssql || !objectSchema || o.obj_schema === objectSchema)) ?? fallbackObj;
		const cols: BackendSchemaColumn[] = obj?.columns ?? [];
		const colNames = cols.map((c) => c.name);
		const pkCols   = cols.filter((c) => c.is_primary).map((c) => c.name);
		const nonPkCols = cols.filter((c) => !c.is_primary).map((c) => c.name);

		// ── FK list ─────────────────────────────────────────────────
		// 🔍 SEARCH: "fk list for join" — columns: from, table, to (same shape for SQLite and MSSQL result)
		const fks: FkRow[] = (fkRaw?.rows ?? []).map((r) => ({
			table: String(r['table'] ?? r['TABLE'] ?? ''),
			from:  String(r['from']  ?? r['FROM']  ?? ''),
			to:    String(r['to']    ?? r['TO']    ?? ''),
		})).filter((f) => f.table && f.from && f.to);

		// ── Deduplicate FKs by target table (take first column per table) ──
		const fkByTable = new Map<string, FkRow>();
		for (const fk of fks) {
			if (!fkByTable.has(fk.table)) fkByTable.set(fk.table, fk);
		}

		// ── Build SELECT ─────────────────────────────────────────────
		const selectCols = colNames.length
			? colNames.map((c) => qs(c)).join(', ')
			: `*`;
		const selectSql = `SELECT ${selectCols}\nFROM ${qs(name)};`;

		// ── Build SELECT with LEFT JOINs (only if FKs exist) ────────
		let selectJoinSql = '';
		if (fkByTable.size > 0) {
			const joinCols = colNames.length ? colNames.map((c) => qs(c)).join(', ') : '*';
			const joinClauses = [...fkByTable.values()]
				.map((fk) => `LEFT JOIN ${qs(fk.table)} ON ${qs(fk.from)} = ${qs(fk.table)}.${qs(fk.to)}`)
				.join('\n');
			selectJoinSql = `SELECT ${joinCols}\nFROM ${qs(name)}\n${joinClauses};`;
		}

		// ── Build INSERT ─────────────────────────────────────────────
		// 🔍 SEARCH: "param name sanitize" — SQLite uses :name params, MSSQL uses @name params
		const param = isMssql
			? (c: string) => `@${c.replace(/\W/g, '_')}`
			: (c: string) => `:${c.replace(/\W/g, '_')}`;
		const insertCols  = nonPkCols.length ? nonPkCols : colNames;
		const insertSql   = colNames.length
			? `INSERT INTO ${qs(name)} (${insertCols.map(qs).join(', ')})\nVALUES (${insertCols.map(param).join(', ')});`
			: `INSERT INTO ${qs(name)} DEFAULT VALUES;`;

		// ── Build UPDATE ─────────────────────────────────────────────
		const updateCols  = nonPkCols.length ? nonPkCols : colNames;
		const updateSetParts = updateCols.map((c) => `${qs(c)} = ${param(c)}`);
		const updateSet   = updateSetParts.length
			? `SET ${updateSetParts[0]}` + (updateSetParts.slice(1).map((s) => `,\n    ${s}`).join(''))
			: 'SET -- no columns';
		const updateWhere = pkCols.length
			? pkCols.map((c) => `${qs(c)} = ${param(c)}`).join(' AND ')
			: '-- add WHERE condition';
		const updateSql   = `UPDATE ${qs(name)}\n${updateSet}\nWHERE ${updateWhere};`;

		// ── Build DELETE ─────────────────────────────────────────────
		const deleteWhere = pkCols.length
			? pkCols.map((c) => `  ${qs(c)} = ${param(c)}`).join('\n  AND ')
			: '  -- add WHERE condition';
		const escapedName = name.replace(/'/g, "''");
		// 🔍 SEARCH: "sqlite_sequence reset comment" — only appended for SQLite
		const deleteSql = isMssql
			? `DELETE FROM ${qs(name)}\nWHERE\n  ${deleteWhere};`
			: `DELETE FROM ${qs(name)}\nWHERE\n  ${deleteWhere};\n\n-- Reset the AUTOINCREMENT counter for this table\n-- DELETE FROM sqlite_sequence WHERE name = '${escapedName}';`;

		// ── Assemble snippets ────────────────────────────────────────
		// 🔍 SEARCH: "assemble snippets" — views get CREATE + SELECT only (no INSERT/UPDATE/DELETE)
		const built: Snippet[] = isView
			? [
				{ id: 'create',  label: 'CREATE',  sql: createSql },
				{ id: 'select',  label: 'SELECT',  sql: selectSql },
				...(selectJoinSql ? [{ id: 'join', label: 'SELECT + JOIN', sql: selectJoinSql }] : []),
			]
			: [
				{ id: 'create',  label: 'CREATE',  sql: createSql    },
				{ id: 'select',  label: 'SELECT',  sql: selectSql    },
				...(selectJoinSql ? [{ id: 'join', label: 'SELECT + JOIN', sql: selectJoinSql }] : []),
				{ id: 'insert',  label: 'INSERT',  sql: insertSql    },
				{ id: 'update',  label: 'UPDATE',  sql: updateSql    },
				{ id: 'delete',  label: 'DELETE',  sql: deleteSql    },
			];

		snippets = built;
		// Keep current selection if still valid, else default to 'create'
		if (!built.some((s) => s.id === activeId)) activeId = 'create';

		loading = false;
	}

	function copySnippet() {
		if (!activeSnippet) return;
		navigator.clipboard.writeText(activeSnippet.sql).catch(() => {});
		copied = true;
		setTimeout(() => (copied = false), 1200);
	}

	// 🔍 SEARCH: "copyPill" | "per-pill copy" — copy icon on each pill; shows Copied tooltip
	// CRITICAL for next agent: uses copiedId (not global copied) to track which pill was clicked
	function copyPill(s: Snippet, e: MouseEvent) {
		e.stopPropagation();
		navigator.clipboard.writeText(s.sql).catch(() => {});
		copiedId = s.id;
		setTimeout(() => { if (copiedId === s.id) copiedId = null; }, 1200);
	}

	function sendToQuery() {
		if (!activeSnippet) return;
		// 🔍 SEARCH: "DDL → Query open tab then dispatch"
		// CRITICAL for next agent: WorkspaceQueryPanel only listens via onMount — must be mounted first.
		// Open the query tab (mounts the component), then dispatch after a tick so the listener is ready.
		const kind = (objectKind === 'view' ? 'view' : 'table') as 'table' | 'view';
		const queryTabId = `${kind}:${dbId}:${objectName}:query` as WorkspaceTabId;
		openTab({ tabId: queryTabId, kind, view: 'query', dbId, objectName });
		const sql = activeSnippet.sql;
		setTimeout(() => {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: sql }));
		}, 50);
	}
</script>

<div class="flex flex-col h-full overflow-hidden bg-base-100">
	<!-- ── Toolbar + pills merged into one row ──────────────────────────── -->
	<!-- 🔍 SEARCH: "DDL toolbar one row" | "pills inline" — tableName | pills | actions in single row -->
	<!-- CRITICAL for next agent:
	     1) Pills section uses overflow-x-auto + shrink so it scrolls without pushing actions off screen
	     2) Actions div must NOT shrink (shrink-0) so Copy/Query/⟳/✕ stay visible
	     3) objectName span is shrink-0 to prevent collapsing on narrow widths -->
	<div class="flex items-center gap-2 px-3 py-1.5 border-b border-base-300 shrink-0 bg-base-200">
		<svg class="w-3.5 h-3.5 opacity-50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/>
		</svg>
		<span class="text-sm font-medium shrink-0">{objectName}</span>
		<!-- pills inline, scrollable -->
		{#if snippets.length > 0}
			<div class="flex items-center gap-0.5 overflow-x-auto min-w-0 flex-1">
				{#each snippets as s}
					<div class="relative flex items-center shrink-0 group">
						<button
							class="btn btn-xs rounded-full pl-3 pr-7 {activeId === s.id ? 'btn-primary' : 'btn-ghost opacity-60 hover:opacity-100'}"
							onclick={() => (activeId = s.id)}
						>{s.label}</button>
						<!-- 🔍 SEARCH: "pill copy btn" — copy icon absolute-right inside pill -->
						<button
							class="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded opacity-0 group-hover:opacity-70 hover:!opacity-100 transition-opacity {activeId === s.id ? 'text-primary-content' : 'text-base-content'}"
							onclick={(e) => copyPill(s, e)}
							title="Copy SQL"
							aria-label="Copy {s.label} SQL"
						>
							{#if copiedId === s.id}
								<span class="text-[10px] font-medium leading-none">✓</span>
							{:else}
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
							{/if}
						</button>
						{#if copiedId === s.id}
							<div class="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-1.5 py-0.5 text-[10px] bg-neutral text-neutral-content rounded pointer-events-none whitespace-nowrap z-50">Copied!</div>
						{/if}
					</div>
				{/each}
			</div>
		{:else}
			<div class="flex-1"></div>
		{/if}
		<div class="ml-auto flex items-center gap-1 shrink-0">
			<button class="btn btn-ghost btn-xs" onclick={copySnippet} disabled={!activeSnippet} title="Copy SQL">
				{copied ? '✓' : 'Copy'}
			</button>
			<button class="btn btn-ghost btn-xs" onclick={sendToQuery} disabled={!activeSnippet} title="Open in Query Lab">
				→ Query
			</button>
			<button class="btn btn-ghost btn-xs" onclick={() => void load(dbId, objectName)} disabled={loading} title="Refresh" aria-label="Refresh">⟳</button>
			{#if onClose}
				<div class="w-px h-4 bg-base-300 mx-0.5"></div>
				<button class="btn btn-ghost btn-xs px-1.5" onclick={onClose} title="Close tab" aria-label="Close tab">
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
				</button>
			{/if}
		</div>
	</div>

	<!-- ── Content ─────────────────────────────────────────────────────── -->
	{#if loading}
		<div class="flex items-center gap-2 p-4 text-xs opacity-50">
			<span class="loading loading-spinner loading-xs"></span><span>Loading…</span>
		</div>
	{:else if error}
		<p class="p-4 text-xs text-error">{error}</p>
	{:else if !activeSnippet}
		<p class="p-4 text-xs opacity-40 italic">No SQL available.</p>
	{:else}
		<!-- 🔍 SEARCH: "ddl code block" | "ddl stmt copy buttons overlay" — read-only, one snippet at a time -->
		<!-- CRITICAL for next agent:
		     1) pointer-events-none on overlay wrapper; pointer-events-auto on buttons only
		     2) top offset = stmtPos.top - ddlScrollTop tracks scroll container scroll
		     3) ddlStmtCopied index drives ✓ tooltip; resets after 1200ms -->
		<div class="relative flex-1 overflow-auto p-3" onscroll={(e) => { ddlScrollTop = e.currentTarget.scrollTop; }}>
			<pre class="font-mono text-xs whitespace-pre-wrap text-base-content/80 bg-base-200 rounded p-3 leading-relaxed">{activeSnippet.sql}</pre>
			{#if ddlStmtPositions.length > 0}
				<div class="absolute right-3 top-3 bottom-3 overflow-hidden pointer-events-none" style="width: 2rem;">
					{#each ddlStmtPositions as stmtPos, i}
						<button
							class="absolute right-1 pointer-events-auto btn btn-ghost btn-xs px-1 opacity-40 hover:opacity-100 font-mono"
							style="top: {stmtPos.top - ddlScrollTop}px; line-height: 20px;"
							title={ddlStmtCopied === i ? 'Copied!' : 'Copy statement'}
							onclick={() => {
								navigator.clipboard.writeText(stmtPos.stmt).catch(() => {});
								ddlStmtCopied = i;
								setTimeout(() => { if (ddlStmtCopied === i) ddlStmtCopied = null; }, 1200);
							}}
						>{ddlStmtCopied === i ? '✓' : '⎘'}</button>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
</div>
