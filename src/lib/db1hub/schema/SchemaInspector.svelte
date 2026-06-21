<!--
FILE: src/lib/db1hub/schema/SchemaInspector.svelte
PURPOSE: Schema Inspector — tree of tables/views/functions. Clicking an item shows column details.
         Real: calls safeInvoke('db_schema', { connection_id }) and caches per connection.
-->
<script lang="ts">
	// 🔍 SEARCH: "SchemaInspector real db_schema" - loads schema from Rust backend per connection
	// CRITICAL for next agent:
	// 1) Backend returns BackendSchemaObject[]; converted to local Schema[] shape here
	// 2) Schema is cached in memory (ephemeral per session) keyed by connection.id
	// 3) On connection switch, clear expanded/selected state before loading new schema
	// 4) MSSQL connections show a database dropdown (mssql_list_databases) that calls mssql_use_database on change
	import { activeConnection } from '../stores/connection.store';
	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaObject } from '../types/db1hub.types';
	//import { llog } from '$lib/system/logging/llog';

	// 🔍 SEARCH: "schema cache ephemeral" — per-session, per-connection cache; no persistence needed
	const schemaCache = new Map<string, Schema[]>();

	interface Column { name: string; type: string; nullable: boolean; pk: boolean }
	interface SchemaObject { name: string; type: 'table' | 'view' | 'function'; columns?: Column[] }
	interface Schema { name: string; objects: SchemaObject[] }

	let expandedSchemas = $state<Set<string>>(new Set());
	let expandedObjects = $state<Set<string>>(new Set());
	let selectedObject = $state<SchemaObject | null>(null);
	let schemaLoading = $state(false);
	// 🔍 SEARCH: "schema state driven by connection" - real backend data
	let schema = $state<Schema[]>([]);

	// 🔍 SEARCH: "mssql db picker state" - populated for mssql connections; empty for other drivers
	let mssqlDatabases = $state<string[]>([]);
	let mssqlCurrentDb = $state('');
	let mssqlDbLoading = $state(false);

	let connection = $derived($activeConnection);
	let isMssql = $derived(connection?.driver === 'mssql');

	function backendToSchema(raw: BackendSchemaObject[]): Schema[] {
		const map = new Map<string, SchemaObject[]>();
		for (const obj of raw) {
			const key = obj.schema || 'main';
			if (!map.has(key)) map.set(key, []);
			map.get(key)!.push({
				name: obj.name,
				type: obj.kind === 'view' ? 'view' : 'table',
				columns: obj.columns.map((c) => ({ name: c.name, type: c.data_type, nullable: c.nullable, pk: c.is_primary })),
			});
		}
		return [...map.entries()].map(([name, objects]) => ({ name, objects }));
	}

	// 🔍 SEARCH: "loadSchema" - fetches schema for the given connection id, updates cache
	async function loadSchema(connId: string) {
		schemaLoading = true;
		schema = [];
		// clear this connection's cache entry so we always get fresh data after a DB switch
		schemaCache.delete(connId);
		const result = await safeInvoke<BackendSchemaObject[] | null>('db_schema', { connectionId: connId }, () => null);
		schemaLoading = false;
		if (!result) return;
		const converted = backendToSchema(result);
		schema = converted;
		// 🔍 SEARCH: "schema auto-expand all groups" — expand every top-level group (DB or schema name)
		expandedSchemas = new Set(converted.map((s) => s.name));
		schemaCache.set(connId, converted);
	}

	// 🔍 SEARCH: "schema load on connection change" - real safeInvoke call + cache
	// CRITICAL for next agent: cache is read-first; backend called on cache miss or missing connection key
	$effect(() => {
		const conn = connection;
		expandedSchemas = new Set();
		expandedObjects = new Set();
		selectedObject = null;
		schema = [];
		mssqlDatabases = [];
		mssqlCurrentDb = '';
		if (!conn) return;

		// For MSSQL: load DB list + current DB in parallel with schema
		if (conn.driver === 'mssql') {
			void loadMssqlDatabases(conn.id);
			// CRITICAL for next agent: MSSQL multi-db mode always bypasses cache — fxasp may not be in
			// old cached data (cache stored before the filter fix). Always load fresh from backend.
			void loadSchema(conn.id);
			return;
		}

		// Try cache first
		const cached = schemaCache.get(conn.id);
		if (cached) { schema = cached; expandedSchemas = new Set(schema.map((s) => s.name)); return; }

		void loadSchema(conn.id);
	});

	// 🔍 SEARCH: "loadMssqlDatabases" - calls mssql_list_databases + mssql_active_database for the DB picker
	async function loadMssqlDatabases(connId: string) {
		mssqlDbLoading = true;
		const [dbs, activeDb] = await Promise.all([
			safeInvoke<string[] | null>('mssql_list_databases', { connectionId: connId }, () => null),
			safeInvoke<string | null>('mssql_active_database', { connectionId: connId }, () => null),
		]);
		mssqlDatabases = dbs ?? [];
		mssqlCurrentDb = activeDb ?? '';
		mssqlDbLoading = false;
	}

	// 🔍 SEARCH: "switchMssqlDatabase" - calls mssql_use_database, invalidates schema cache, reloads schema
	async function switchMssqlDatabase(db: string) {
		const conn = connection;
		if (!conn || conn.driver !== 'mssql') return;
		if (db === mssqlCurrentDb) return;
		const newDb = await safeInvoke<string | null>('mssql_use_database', { connectionId: conn.id, database: db }, () => null);
		if (!newDb) return;
		mssqlCurrentDb = newDb;
		expandedSchemas = new Set();
		expandedObjects = new Set();
		selectedObject = null;
		void loadSchema(conn.id);
	}

	function toggleSchema(name: string) {
		const next = new Set(expandedSchemas);
		next.has(name) ? next.delete(name) : next.add(name);
		expandedSchemas = next;
	}

	function toggleObject(key: string, obj: SchemaObject) {
		const next = new Set(expandedObjects);
		next.has(key) ? next.delete(key) : next.add(key);
		expandedObjects = next;
		selectedObject = obj;
	}

	const typeIcon: Record<string, string> = { table: '▤', view: '◫', function: 'ƒ' };
	const typeColor: Record<string, string> = {
		table: 'text-primary', view: 'text-secondary', function: 'text-accent',
	};
</script>

<div class="schema-inspector flex flex-col h-full overflow-hidden">
	<!-- Toolbar -->
	<div class="flex items-center gap-2 px-3 py-2 border-b border-base-300 bg-base-200 flex-shrink-0">
		<span class="text-xs font-semibold">Schema</span>
		<div class="flex-1"></div>
		<!-- 🔍 SEARCH: "mssql db picker toolbar" - dropdown only shown for MSSQL connections; triggers USE + schema reload -->
		{#if isMssql && connection}
			{#if mssqlDbLoading}
				<span class="loading loading-spinner loading-xs opacity-40"></span>
			{:else if mssqlDatabases.length > 0}
				<select
					class="select select-xs select-bordered max-w-[140px]"
					value={mssqlCurrentDb}
					onchange={(e) => switchMssqlDatabase(e.currentTarget.value)}
					title="Switch database"
				>
					{#each mssqlDatabases as db}
						<option value={db}>{db}</option>
					{/each}
				</select>
			{:else if mssqlCurrentDb}
				<span class="badge badge-ghost badge-sm font-mono text-[10px]">{mssqlCurrentDb}</span>
			{/if}
		{/if}
		{#if connection}
			<span class="badge badge-success badge-sm">{connection.label}</span>
		{:else}
			<span class="badge badge-warning badge-sm text-xs">No connection</span>
		{/if}
	</div>

	{#if !connection}
		<div class="flex-1 flex items-center justify-center text-base-content/30 text-xs p-4 text-center">
			Select a connection in the navigator to browse schema
		</div>
	{:else}
		<!-- Schema tree + detail split -->
		<div class="flex flex-1 overflow-hidden min-h-0">
			<!-- Tree (left, ~50%) -->
			<div class="w-1/2 overflow-y-auto border-r border-base-300 text-sm">
				{#each schema as sch}
					<!-- Schema group header -->
					<button
						class="w-full flex items-center gap-1 px-2 py-1 hover:bg-base-200 text-xs font-semibold text-base-content/60 uppercase"
						onclick={() => toggleSchema(sch.name)}
					>
						<span>{expandedSchemas.has(sch.name) ? '▾' : '▸'}</span>
						{sch.name}
					</button>

					{#if expandedSchemas.has(sch.name)}
						{#each sch.objects as obj}
							{@const key = `${sch.name}.${obj.name}`}
							<button
								class="w-full flex items-center gap-1.5 pl-5 pr-2 py-1 text-xs hover:bg-base-200 text-left"
								class:bg-base-300={selectedObject?.name === obj.name}
								onclick={() => toggleObject(key, obj)}
							>
								<span class="font-mono {typeColor[obj.type]}">{typeIcon[obj.type]}</span>
								<span class="flex-1 truncate">{obj.name}</span>
								<span class="opacity-30 text-[10px]">{obj.type}</span>
							</button>

							{#if expandedObjects.has(key) && obj.columns}
								{#each obj.columns as col}
									<div class="flex items-center gap-1 pl-9 pr-2 py-0.5 text-[11px] text-base-content/50">
										{#if col.pk}<span class="text-warning text-[10px]">🔑</span>{/if}
										<span class="font-mono flex-1 truncate">{col.name}</span>
										<span class="opacity-40 font-mono">{col.type}</span>
										{#if col.nullable}<span class="opacity-30 ml-1">?</span>{/if}
									</div>
								{/each}
							{/if}
						{/each}
					{/if}
				{/each}
			</div>

			<!-- Detail panel (right, ~50%) -->
			<div class="flex-1 overflow-y-auto p-3 text-xs">
				{#if selectedObject}
					<p class="font-semibold mb-2 text-sm flex items-center gap-1.5">
						<span class="font-mono {typeColor[selectedObject.type]}">{typeIcon[selectedObject.type]}</span>
						{selectedObject.name}
						<span class="badge badge-xs badge-ghost">{selectedObject.type}</span>
					</p>
					{#if selectedObject.columns}
						<table class="table table-xs w-full">
							<thead>
								<tr>
									<th>Column</th>
									<th>Type</th>
									<th class="text-center">PK</th>
									<th class="text-center">Null</th>
								</tr>
							</thead>
							<tbody>
								{#each selectedObject.columns as col}
									<tr>
										<td class="font-mono">{col.name}</td>
										<td class="font-mono opacity-60">{col.type}</td>
										<td class="text-center">{col.pk ? '✓' : ''}</td>
										<td class="text-center opacity-40">{col.nullable ? '?' : ''}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					{/if}
				{:else}
					<p class="opacity-30 italic">Click a table or view to inspect</p>
				{/if}
			</div>
		</div>
	{/if}
</div>
