<!--
FILE: src/lib/db1hub/workspace/WorkspaceIndexesPanel.svelte
PURPOSE: P2 tab — Indexes view for a table. Shows index metadata from db_schema.
-->
<script lang="ts">
	// 🔍 SEARCH: "workspace indexes panel"
	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaIndex, BackendSchemaObject, BackendSchemaColumn } from '../types/db1hub.types';
	import CreateIndexPanel from './CreateIndexPanel.svelte';
	import { onMount } from 'svelte';

	interface Props {
		dbId: string;
		objectName: string;
		driver?: string;
		databaseContext?: string;
		objectSqlSchema?: string;
	}
	let { dbId, objectName, driver = 'sqlite', databaseContext = '', objectSqlSchema = '' }: Props = $props();

	let indexes    = $state<BackendSchemaIndex[]>([]);
	let columns    = $state<BackendSchemaColumn[]>([]);
	let loading    = $state(false);
	let error      = $state<string | null>(null);
	let showEditor = $state(false);
	let editorMode = $state<'create' | 'edit'>('create');
	let activeIndexName = $state('');

	// 🔍 SEARCH: "create-index event listener" — db-tree dispatches this when user clicks Create Index…
	onMount(() => {
		const createHandler = (e: Event) => {
			const { dbId: evDb, tableName: evTable } = (e as CustomEvent<{ dbId: string; tableName: string }>).detail;
			if (evDb === dbId && evTable === objectName) {
				editorMode = 'create';
				activeIndexName = '';
				showEditor = true;
			}
		};
		// 🔍 SEARCH: "open-index event listener" — db-tree dispatches this when user clicks a custom index to open it for editing
		const openHandler = (e: Event) => {
			const { dbId: evDb, tableName: evTable, indexName: evIdx } = (e as CustomEvent<{ dbId: string; tableName: string; indexName: string }>).detail;
			if (evDb === dbId && evTable === objectName) openEditPanel(evIdx);
		};
		window.addEventListener('db1hub:create-index', createHandler);
		window.addEventListener('db1hub:open-index', openHandler);
		return () => {
			window.removeEventListener('db1hub:create-index', createHandler);
			window.removeEventListener('db1hub:open-index', openHandler);
		};
	});

	const ORIGIN_LABEL: Record<string, string> = {
		c:  'Manual',
		u:  'Unique constraint',
		pk: 'Primary key',
	};

	// 🔍 SEARCH: "ensure MSSQL indexes context" — switch to the correct DB before db_schema / sys.* metadata reads
	// CRITICAL for next agent:
	// 1) databaseContext = MSSQL database name; objectSqlSchema = SQL schema (dbo, etc.).
	// 2) New-table tabs must load metadata from the same DB that CREATE TABLE just used.
	// 3) Safe no-op for SQLite and other drivers.
	async function ensureMssqlDatabaseContext(): Promise<void> {
		const db = databaseContext.trim();
		if (driver !== 'mssql' || !db) return;
		await safeInvoke('mssql_use_database', { connectionId: dbId, database: db }, () => null);
	}

	$effect(() => {
		const id = dbId;
		const name = objectName;
		const dbCtx = databaseContext;
		const sqlSchema = objectSqlSchema;
		if (!id || !name || dbCtx === undefined || sqlSchema === undefined) return;
		void load(id, name);
	});

	// 🔍 SEARCH: "delete index" | "driver-aware drop index" — SQLite: DROP INDEX "name"; MSSQL: DROP INDEX [name] ON [table]
	let deleting = $state<string | null>(null);
	async function deleteIndex(idxName: string) {
		deleting = idxName;
		await ensureMssqlDatabaseContext();
		const qd = (s: string) => `"${s.replace(/"/g, '""')}"`;
		const qm = (s: string) => `[${s.replace(/]/g, ']]')}]`;
		const q  = (s: string) => driver === 'mssql' ? qm(s) : qd(s);
		const target = driver === 'mssql' && objectSqlSchema.trim()
			? `${q(objectSqlSchema.trim())}.${q(objectName)}`
			: q(objectName);
		const sql = driver === 'mssql'
			? `DROP INDEX ${q(idxName)} ON ${target};`
			: `DROP INDEX ${q(idxName)};`;
		const result = await safeInvoke('db_query', { connectionId: dbId, sql }, () => null);
		deleting = null;
		void load(dbId, objectName);
	}

	// 🔍 SEARCH: "open edit index panel" | "manual index row click"
	// CRITICAL for next agent:
	// 1) Row click opens the same CreateIndexPanel in edit mode for manual SQLite indexes.
	// 2) The shared CreateIndexPanel now also handles MSSQL create flow via passed DB/schema context.
	// 3) Do-not-break rule: pk/u system-managed indexes stay non-editable.
	function openCreatePanel(): void {
		editorMode = 'create';
		activeIndexName = '';
		showEditor = true;
	}

	function openEditPanel(idxName: string): void {
		editorMode = 'edit';
		activeIndexName = idxName;
		showEditor = true;
	}

	function closeEditor(): void {
		showEditor = false;
		editorMode = 'create';
		activeIndexName = '';
	}

	function findSchemaObject(schema: BackendSchemaObject[], name: string): BackendSchemaObject | undefined {
		const dbCtx = databaseContext.trim();
		const sqlSchema = objectSqlSchema.trim();
		return schema.find((o) =>
			o.name === name &&
			(driver !== 'mssql' || !dbCtx || o.schema === dbCtx) &&
			(driver !== 'mssql' || !sqlSchema || o.obj_schema === sqlSchema)
		);
	}

	async function loadMssqlDirectFallback(name: string): Promise<boolean> {
		const escName = name.replace(/'/g, "''");
		const schemaName = objectSqlSchema.trim() || 'dbo';
		const escSchema = schemaName.replace(/'/g, "''");

		type QueryResult = { rows: Record<string, unknown>[] } | null;
		const [colRaw, idxRaw] = await Promise.all([
			safeInvoke<QueryResult>('db_query', {
				connectionId: dbId,
				sql: `SELECT c.COLUMN_NAME AS [name], c.DATA_TYPE AS [data_type], CASE c.IS_NULLABLE WHEN 'YES' THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS [nullable], CASE WHEN kcu.COLUMN_NAME IS NOT NULL THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS [is_primary] FROM INFORMATION_SCHEMA.COLUMNS c LEFT JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON kcu.TABLE_SCHEMA = c.TABLE_SCHEMA AND kcu.TABLE_NAME = c.TABLE_NAME AND kcu.COLUMN_NAME = c.COLUMN_NAME AND EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc WHERE tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY') WHERE c.TABLE_NAME = N'${escName}' AND c.TABLE_SCHEMA = N'${escSchema}' ORDER BY c.ORDINAL_POSITION`,
			}, () => null),
			safeInvoke<QueryResult>('db_query', {
				connectionId: dbId,
				sql: `SELECT i.name AS [name], CAST(i.is_unique AS BIT) AS [unique], CASE WHEN i.is_primary_key = 1 THEN 'pk' WHEN i.is_unique_constraint = 1 THEN 'u' ELSE 'c' END AS [origin], CAST(i.has_filter AS BIT) AS [partial] FROM sys.tables st JOIN sys.schemas s ON s.schema_id = st.schema_id JOIN sys.indexes i ON i.object_id = st.object_id WHERE st.name = N'${escName}' AND s.name = N'${escSchema}' AND i.name IS NOT NULL AND i.type_desc <> 'HEAP' AND i.is_hypothetical = 0 ORDER BY i.is_primary_key DESC, i.is_unique_constraint DESC, i.name`,
			}, () => null),
		]);

		const fallbackColumns: BackendSchemaColumn[] = (colRaw?.rows ?? []).map((r) => ({
			name: String(r['name'] ?? ''),
			data_type: String(r['data_type'] ?? '').toUpperCase(),
			nullable: Boolean(r['nullable'] ?? false),
			is_primary: Boolean(r['is_primary'] ?? false),
			is_identity: false,
		})).filter((c) => c.name);

		if (fallbackColumns.length === 0) return false;

		columns = fallbackColumns;
		indexes = (idxRaw?.rows ?? []).map((r) => ({
			name: String(r['name'] ?? ''),
			unique: Boolean(r['unique'] ?? false),
			origin: String(r['origin'] ?? 'c'),
			partial: Boolean(r['partial'] ?? false),
		})).filter((idx) => idx.name);
		return true;
	}

	async function load(id: string, name: string) {
		await ensureMssqlDatabaseContext();
		loading = true;
		error = null;
		const schema = await safeInvoke<BackendSchemaObject[] | null>(
			'db_schema', { connectionId: id }, () => null
		);
		if (schema) {
			const obj = findSchemaObject(schema, name);
			indexes = obj?.indexes ?? [];
			columns = obj?.columns ?? [];
			if (!obj) {
				const recovered = driver === 'mssql' ? await loadMssqlDirectFallback(name) : false;
				if (!recovered) error = `Table "${name}" not found in schema.`;
			}
		} else {
			error = 'Failed to load schema.';
		}
		loading = false;
	}
</script>

<div class="flex flex-col h-full overflow-hidden bg-base-100">
	<div class="flex items-center gap-2 px-3 py-1.5 border-b border-base-300 shrink-0 bg-base-200">
		<svg class="w-3.5 h-3.5 opacity-50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path d="M4 6h16M4 10h16M4 14h10M4 18h6"/>
		</svg>
		<span class="text-sm font-medium">{objectName}</span>
		<span class="text-xs opacity-40">Indexes</span>
		<span class="ml-auto badge badge-ghost badge-xs">{indexes.length}</span>
		<button class="btn btn-ghost btn-xs" onclick={() => void load(dbId, objectName)} disabled={loading} title="Refresh" aria-label="Refresh indexes">⟳</button>
	</div>

	{#if loading}
		<div class="flex items-center gap-2 p-4 text-xs opacity-50">
			<span class="loading loading-spinner loading-xs"></span><span>Loading…</span>
		</div>
	{:else if error}
		<p class="p-4 text-xs text-error">{error}</p>
	{:else}
		<div class="flex-1 overflow-auto">
			<table class="table table-xs table-pin-rows w-full text-xs">
				<thead>
					<tr class="bg-base-200">
						<th class="w-7 text-center">#</th>
						<th>Name</th>
						<th class="text-center">Unique</th>
						<th class="text-center">Partial</th>
						<th>Origin</th>
						<th class="w-16"></th>
					</tr>
				</thead>
				<tbody>
					{#each indexes as idx, i (idx.name)}
						<tr
							class="hover group/idxrow {idx.origin === 'c' ? 'cursor-pointer' : ''}"
							onclick={() => idx.origin === 'c' && openEditPanel(idx.name)}
						>
							<td class="text-center opacity-40 select-none">{i + 1}</td>
							<td class="font-mono">{idx.name}</td>
							<td class="text-center">
								{#if idx.unique}<span class="badge badge-accent badge-xs">U</span>{:else}<span class="opacity-30">—</span>{/if}
							</td>
							<td class="text-center">
								{#if idx.partial}<span class="badge badge-ghost badge-xs">P</span>{:else}<span class="opacity-30">—</span>{/if}
							</td>
							<td class="opacity-60">{ORIGIN_LABEL[idx.origin] ?? idx.origin}</td>
							<td class="text-center py-1 px-1">
								<!-- 🔍 SEARCH: "index row action buttons" — row click edits manual SQLite indexes; button deletes -->
								{#if idx.origin === 'c'}
								<button
									class="btn btn-ghost btn-xs px-1 opacity-0 hover:opacity-100 group-hover/idxrow:opacity-50 hover:text-error transition-opacity"
									class:loading={deleting === idx.name}
									onclick={(e) => { e.stopPropagation(); void deleteIndex(idx.name); }}
									title="Delete index"
									aria-label="Delete index {idx.name}"
									disabled={deleting !== null}
								>✕</button>
								{:else}
								<span class="opacity-20 text-xs px-1" title="System-managed index — cannot be dropped">🔒</span>
								{/if}
							</td>
						</tr>
					{/each}
					<!-- 🔍 SEARCH: "add index row" — + row: click=open create panel, mirrors CreateTablePanel pattern -->
					<tr
						class="text-xs cursor-pointer hover:bg-base-200 opacity-30 hover:opacity-80"
						onclick={openCreatePanel}
						role="button"
					>
						<td class="text-center select-none font-bold text-base text-primary" title="Add index">+</td>
						<td colspan="5" class="text-xs italic opacity-50 pl-1">Add index</td>
					</tr>
				</tbody>
			</table>
		</div>
	{/if}
</div>

{#if showEditor}
	<CreateIndexPanel
		{dbId}
		tableName={objectName}
		columns={columns.map((c) => c.name)}
		columnDefs={columns}
		mode={editorMode}
		initialIndexName={activeIndexName}
		{driver}
		databaseContext={databaseContext}
		objectSqlSchema={objectSqlSchema}
		onClose={closeEditor}
		onSaved={() => { closeEditor(); void load(dbId, objectName); }}
	/>
{/if}
