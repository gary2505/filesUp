<!--
FILE: src/lib/db1hub/panels/db-tree.svelte
USED BY: P1-Navigator.svelte
PURPOSE: DB schema tree — DBeaver-style: DB root node → Tables(N)/Views(N) → table → Columns(N)/Indexes/Triggers.
TRIGGER: mount / connectionId prop change
FUNCTIONS: loadSchema, toggleGroup, toggleItem, toggleSubGroup, onRightClick, ctxAction
CRITICAL:
1) db_schema called only on connectionId change — not on every render
2) Filter matches table/view name OR any column name (keep parent visible when child matches)
3) Context menu listens for window click to close — do NOT stopPropagation on tree nodes
4) DB root node wraps all content; dbRootOpen controls Tables/Views visibility
5) Columns/Indexes/Triggers sub-groups always shown under expanded table
-->
<script module lang="ts">
	import type { BackendSchemaObject as CachedSchemaObject } from '../types/db1hub.types';

	// 🔍 SEARCH: "db-tree schema cache" | "db-tree inflight"
	// CRITICAL for next agent:
	// 1) cache key is connectionId only — do NOT mix label/driver into cache identity
	// 2) inflight map prevents duplicate db_schema calls for the same connection
	// 3) force refresh must delete cache before requesting fresh data
	const schemaCache = new Map<string, CachedSchemaObject[]>();
	const schemaInflight = new Map<string, Promise<CachedSchemaObject[] | null>>();
</script>

<script lang="ts">
	// 🔍 SEARCH: "db-tree props" - connectionId drives schema load; label/driver for root node
	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaObject, BackendSchemaIndex, BackendSchemaTrigger, ConnectionProfile } from '../types/db1hub.types';
	import { openNodeTab, openTableViewTab, setSelectedNode, selectedNodeId, invalidateForDb, openCreateTableTab, openCreateSpTab, openCreateViewTab, openProcedureTab, openTableContext, buildDb1HubBookmarkEntry } from '../stores/workspace.store';
	import { removeConnection } from '../connection-hub/connection-hub.service';
	import { showSnackbar } from '../../features/ui/snackbar.store';
	import { bookmarksStore, addBookmark, removeBookmark } from '../bookmarks/bookmarks-store';
	import { onMount, untrack } from 'svelte';
	import { db1hub } from '$lib/settings/registry';

	interface TableCreatedDetail {
		connectionId: string;
		tableName: string;
		objectSchema?: string;
		objectSqlSchema?: string;
	}

	interface Props {
		connectionId: string;
		connectionLabel?: string;
		connectionDriver?: string;
		connectionStatus?: ConnectionProfile['status'];
		connectionError?: string | null;
		searchQuery?: string;
		hideRoot?: boolean;
		bookmarkReveal?: { connectionId: string; databaseName?: string; stamp: number } | null;
	}

	let { connectionId, connectionLabel = '', connectionDriver = '', connectionStatus = 'disconnected', connectionError = null, searchQuery = '', hideRoot = false, bookmarkReveal = null }: Props = $props();

	// 🔍 SEARCH: "db-tree schema state"
	let schemaObjects = $state<BackendSchemaObject[]>([]);
	let mssqlDatabaseNames = $state<string[]>([]);
	let loading = $state(false);
	let loadError = $state<string | null>(null);
	// 🔍 SEARCH: "db-tree root open" - DB root node collapsed state
	let dbRootOpen = $state(true);
	let expandedItems = $state(new Set<string>());
	let expandedGroups = $state(new Set<string>(['tables']));
	// 🔍 SEARCH: "db-tree sub-groups" - col:name, idx:name, trg:name per table
	let expandedSubGroups = $state(new Set<string>());
	// 🔍 SEARCH: "db-tree collapsed db groups" — MSSQL multi-DB: which DB-name headers are collapsed
	let collapsedDbGroups = $state(new Set<string>());
	// 🔍 SEARCH: "db-tree db groups initialized" — only auto-collapse once per connection load
	// CRITICAL for next agent:
	// 1) reset to false ONLY when connectionId changes
	// 2) prevents refreshes/re-renders from repeatedly overriding user manual expand/collapse choices
	let didInitDbGroups = $state(false);

	// 🔍 SEARCH: "db-tree context menu state"
	// CRITICAL for next agent: parentName is the parent table/view name for column/index/trigger items
	// 🔍 SEARCH: "ctxMenu schema" — schema = DB name; sqlSchema = SQL schema (dbo) for MSSQL 3-part FROM
	let ctxMenu = $state<{ x: number; y: number; kind: string; name: string; parentName: string; schema: string; sqlSchema: string } | null>(null);	// 🔍 SEARCH: "db-tree confirm dialog" — danger actions require confirmation before executing
	// CRITICAL for next agent: drop actions do NOT execute immediately; they set confirmDialog
	let confirmDialog = $state<{ action: string; kind: string; name: string; parentName: string; sql: string } | null>(null);
	let bookmarkEntries = $derived($bookmarksStore);
	// 🔍 SEARCH: "db-tree skip drop confirm" — settings pref; when true, bypass confirm dialog
	let skipDropConfirm = $state(false);
	// async hydrate skipDropConfirm from db1hub settings
	void db1hub.loadSettings().then((file) => { skipDropConfirm = (file.skipDropConfirm as boolean) ?? false; }).catch(() => {});
	let doNotAskAgain = $state(false);
	let activeLoadToken = 0;
	// 🔍 SEARCH: "db-tree pending next select" — after a table drop, auto-select next/prev table
	// CRITICAL for next agent:
	// 1) Set BEFORE the drop executes (while tables[] still contains the dropped item)
	// 2) Consumed in loadSchema() after schemaObjects refreshes — then cleared
	let pendingNextSelect = $state<string | null>(null);

	// Returns the name of the table that should be selected after `droppedName` is removed.
	// Uses the current `tables` derived list (still includes the dropped item at call time).
	function computeNextTable(droppedName: string): string | null {
		const idx = tables.findIndex((t) => t.name === droppedName);
		if (idx === -1) return null;
		if (tables.length <= 1) return null; // no other table
		// prefer next; fall back to prev when it's the last item
		return idx < tables.length - 1 ? tables[idx + 1].name : tables[idx - 1].name;
	}

	// 🔍 SEARCH: "db-tree incremental add" | "table-created event"
	// CRITICAL for next agent:
	// 1) Create Table should append a minimal table object locally instead of forcing a full db_schema reload.
	// 2) Update schemaCache too, or a later non-force load would resurrect the stale pre-create snapshot.
	// 3) Keep empty columns/indexes/triggers for the optimistic row; detailed metadata can load later when the user opens tabs.
	function insertCreatedTable(detail: TableCreatedDetail) {
		if (detail.connectionId !== connectionId) return;
		const tableName = detail.tableName.trim();
		if (!tableName) return;
		const objectSchema = detail.objectSchema?.trim() || (connectionDriver === 'mssql' ? '' : 'main');
		const objectSqlSchema = detail.objectSqlSchema?.trim() || '';
		const alreadyExists = schemaObjects.some((o) =>
			o.kind === 'table' &&
			o.name === tableName &&
			(o.schema ?? '') === objectSchema &&
			(o.obj_schema ?? '') === objectSqlSchema
		);
		if (alreadyExists) return;

		const newTable: BackendSchemaObject = {
			schema: objectSchema,
			obj_schema: objectSqlSchema,
			name: tableName,
			kind: 'table',
			columns: [],
			indexes: [],
			triggers: [],
		};

		const updatedObjects = [...schemaObjects, newTable];
		schemaObjects = updatedObjects;
		schemaCache.set(connectionId, updatedObjects);
		loadError = null;
		loading = false;

		if (connectionDriver === 'mssql' && objectSchema && !isSystemMssqlDatabase(objectSchema) && !isDwInstanceMssqlDatabase(objectSchema)) {
			if (!mssqlDatabaseNames.some((name) => name.toLowerCase() === objectSchema.toLowerCase())) {
				mssqlDatabaseNames = [...mssqlDatabaseNames, objectSchema].sort(compareDatabaseNames);
			}
			collapsedDbGroups = new Set([...collapsedDbGroups].filter((name) => name !== objectSchema));
			expandedGroups = new Set([...expandedGroups, 'databases_root', `dbgroup:${objectSchema}:tables`]);
		} else {
			expandedGroups = new Set([...expandedGroups, 'tables']);
		}
	}

	// 🔍 SEARCH: "db-tree schema refresh event"
	// CRITICAL for next agent:
	// 1) db1hub:schema-refresh is still used for destructive/complex changes that need a real reload.
	// 2) db1hub:table-created is the cheap path for Create Table — append locally, no full P1 reload flash.
	onMount(() => {
		const refreshHandler = (e: Event) => {
			const detail = (e as CustomEvent<string>).detail;
			if (detail === connectionId) void loadSchema(connectionId, true);
		};
		const tableCreatedHandler = (e: Event) => {
			insertCreatedTable((e as CustomEvent<TableCreatedDetail>).detail);
		};
		window.addEventListener('db1hub:schema-refresh', refreshHandler);
		window.addEventListener('db1hub:table-created', tableCreatedHandler);
		return () => {
			window.removeEventListener('db1hub:schema-refresh', refreshHandler);
			window.removeEventListener('db1hub:table-created', tableCreatedHandler);
		};
	});

	// 🔍 SEARCH: "db-tree prev loaded id" - tracks last connectionId that reset state
	// CRITICAL for next agent:
	// 1) plain let (not $state) so writes do NOT retrigger the effect
	// 2) this lets $effect distinguish connectionId-change resets from status-only changes
	let prevLoadedId: string | null = null;

	// 🔍 SEARCH: "db-tree load on connectionId change"
	// CRITICAL for next agent:
	// 1) reset tree state ONLY when connectionId changes — not on every connectionStatus flip
	//    so expanded nodes survive reconnect cycles without collapsing
	// 2) set loading=true BEFORE calling async loadSchema to prevent
	//    the brief "No schema objects found" flash that appears when schemaObjects=[] and loading=false
	// 3) expandedGroups is also reset here so each new connection starts with Tables expanded
	$effect(() => {
		const id = connectionId;
		const status = connectionStatus;
		if (id !== prevLoadedId) {
			schemaObjects = [];
			mssqlDatabaseNames = [];
			expandedItems = new Set();
			expandedSubGroups = new Set();
			expandedGroups = new Set(['tables', 'databases_root']);
			collapsedDbGroups = new Set();
			didInitDbGroups = false;
			dbRootOpen = true;
			prevLoadedId = id;
		}
		if (!id) {
			loadError = null;
			loading = false;
			return;
		}
		if (status !== 'connected') {
			// 🔍 SEARCH: "db-tree wait for connection" - schema should load only after backend pool is ready
			// CRITICAL for next agent:
			// 1) navigator kicks off ensureConnectionOpen(); this component waits for status flip to connected
			// 2) prevents false "open the connection first" errors during async connect race
			loadError = null;
			loading = false;
			return;
		}
		loading = true;
		void loadSchema(id);
	});

	async function requestSchema(id: string, forceRefresh = false): Promise<BackendSchemaObject[] | null> {
		if (forceRefresh) {
			schemaCache.delete(id);
		}

		const cached = !forceRefresh ? schemaCache.get(id) : undefined;
		if (cached) {
			return cached;
		}

		const inflight = !forceRefresh ? schemaInflight.get(id) : undefined;
		if (inflight) {
			return inflight;
		}

		// 🔍 SEARCH: "db-tree navigator schema invoke" | "mssql_navigator_schema" - P1 tree must fetch all MSSQL DB objects, not only the active database
		// CRITICAL for next agent:
		// 1) MSSQL uses mssql_navigator_schema so folders like fx1 keep real children even when active_db is fxasp.
		// 2) Other drivers keep the shared db_schema path unchanged.
		// 3) Cache key stays connectionId-only because the navigator payload is instance-scoped for the life of the connection.
		const request = safeInvoke<BackendSchemaObject[] | null>(
			connectionDriver === 'mssql' ? 'mssql_navigator_schema' : 'db_schema',
			{ connectionId: id },
			() => null
		).then((result) => {
			// 🔍 SEARCH: "db-tree schema-raw ipc" — logs raw IPC result before cache
			const fxaspN = result ? result.filter((o) => o.schema === 'fxasp').length : -1;
			if (result) schemaCache.set(id, result);
			return result;
		}).finally(() => {
			if (schemaInflight.get(id) === request) {
				schemaInflight.delete(id);
			}
		});

		schemaInflight.set(id, request);
		return request;
	}

	// 🔍 SEARCH: "db-tree guarded load" | "db-tree stale token"
	// CRITICAL for next agent:
	// 1) activeLoadToken prevents stale async schema responses from overwriting current tree state
	// 2) requestSchema handles cache + inflight reuse; loadSchema only applies the latest result
	// 3) refresh button must call loadSchema(connectionId, true) to bypass cache safely
	async function loadSchema(id: string, forceRefresh = false) {
		const token = ++activeLoadToken;
		loading = true;
		loadError = null;
		const result = await requestSchema(id, forceRefresh);
		if (token !== activeLoadToken || id !== connectionId) {
			return;
		}
		if (result) {
			schemaObjects = result;
			// 🔍 SEARCH: "db-tree load mssql databases" | "db-tree system databases" - load instance DB names so MSSQL P1 can render Databases/System databases/custom db folders
			// CRITICAL for next agent:
			// 1) mssql_list_databases is P1 tree metadata only — schemaObjects remain the source of tables/views children
			// 2) keep the stale-token guard after the async IPC call so fast connection switches cannot overwrite another tree
			// 3) do-not-break rule: non-MSSQL connections must leave mssqlDatabaseNames empty and keep the legacy tree
			let listedMssqlDatabases: string[] = [];
			if (connectionDriver === 'mssql') {
				const listed = await safeInvoke<string[] | null>('mssql_list_databases', { connectionId: id }, () => null);
				if (token !== activeLoadToken || id !== connectionId) {
					return;
				}
				listedMssqlDatabases = listed ?? [];
				mssqlDatabaseNames = listedMssqlDatabases;
			} else {
				mssqlDatabaseNames = [];
			}
			loading = false;
			// 🔍 SEARCH: "db-tree init collapsed groups" — keep top-level DB folders collapsed except the preferred custom DB
			// CRITICAL for next agent:
			// 1) fxasp is the user's primary DB; keep it expanded by default
			// 2) initialize only once per connection so manual toggles survive refreshes
			// 3) do-not-break rule: collapse only top-level DB folders; System databases has its own default-collapsed state above
			if (!didInitDbGroups) {
				const schemaNames = [...new Set(result.map((o) => o.schema).filter(Boolean))];
				const dbNames = [...new Set([...schemaNames, ...listedMssqlDatabases.filter((name) => !isSystemMssqlDatabase(name))])];
				if (dbNames.length > 1) {
					collapsedDbGroups = new Set(
						dbNames.filter((schema) => schema.toLowerCase() !== 'fxasp')
					);
				}
				didInitDbGroups = true;
			}
			// 🔍 SEARCH: "db-tree post-drop auto-select" — after a table drop, activate next/prev table
			// CRITICAL for next agent:
			// 1) pendingNextSelect is set BEFORE drop executes (when tables[] still has the dropped item)
			// 2) After schema refreshes, dropped table is gone; find pendingNextSelect in new tables list
			// 3) Always clear pendingNextSelect after consuming it (even if table not found)
			if (pendingNextSelect) {
				const nextName = pendingNextSelect;
				pendingNextSelect = null;
				const nextTable = result.find((o) => o.kind === 'table' && o.name === nextName);
				if (nextTable) {
					selectNode('table', nextName);
					openTableContext(connectionId, nextName, 'data');
				}
			}
		} else {
			loading = false;
			mssqlDatabaseNames = [];
			loadError = 'Failed to load schema — open the connection first.';
		}
	}

	// 🔍 SEARCH: "db-tree refresh databases only" | "mssql databases reload" - refresh Databases group without reloading schemaObjects
	// CRITICAL for next agent:
	// 1) MSSQL-only: this action updates mssqlDatabaseNames and leaves tables/views cache untouched.
	// 2) Use for the Databases group context menu so the tree can show newly added/removed DB names quickly.
	// 3) Non-MSSQL falls back to full schema refresh because there is no separate databases list.
	async function loadDatabasesOnly(id: string) {
		if (connectionDriver !== 'mssql') {
			await loadSchema(id, true);
			return;
		}
		const token = ++activeLoadToken;
		loading = true;
		loadError = null;
		const listed = await safeInvoke<string[] | null>('mssql_list_databases', { connectionId: id }, () => null);
		if (token !== activeLoadToken || id !== connectionId) return;
		mssqlDatabaseNames = listed ?? [];
		loading = false;
	}

	// 🔍 SEARCH: "db-tree refresh tables only" | "table list reload only" - refresh only table objects, preserving views and DB metadata
	// CRITICAL for next agent:
	// 1) schemaFilter="" => replace all table objects; schemaFilter="fxasp" => replace only that DB's tables.
	// 2) Views are intentionally preserved so a Tables-group refresh does not disturb the Views list.
	// 3) Force refresh must bypass cache because table create/drop/rename should show immediately in the tree.
	async function loadTablesOnly(id: string, schemaFilter = '') {
		const token = ++activeLoadToken;
		loading = true;
		loadError = null;
		const result = await requestSchema(id, true);
		if (token !== activeLoadToken || id !== connectionId) return;
		if (!result) {
			loading = false;
			loadError = 'Failed to load schema — open the connection first.';
			return;
		}
		const freshTables = result.filter((o) => o.kind === 'table' && (!schemaFilter || o.schema === schemaFilter));
		const preservedObjects = schemaObjects.filter((o) => o.kind !== 'table' || (schemaFilter ? o.schema !== schemaFilter : false));
		schemaObjects = [...preservedObjects, ...freshTables];
		loading = false;
	}

	// 🔍 SEARCH: "db-tree filter derived" - parent stays visible when any child column matches
	let q = $derived(searchQuery.toLowerCase());
	let showTreeBody = $derived(hideRoot || dbRootOpen);
	const CORE_SYSTEM_MSSQL_DATABASE_NAMES = ['master', 'model', 'msdb', 'tempdb'] as const;
	const CORE_SYSTEM_MSSQL_DATABASE_NAME_SET = new Set(CORE_SYSTEM_MSSQL_DATABASE_NAMES);
	const DW_INSTANCE_MSSQL_DATABASE_NAMES = ['DWConfiguration', 'Dwdiagnostic', 'DWQueue'] as const;
	const DW_INSTANCE_MSSQL_DATABASE_NAME_SET = new Set(DW_INSTANCE_MSSQL_DATABASE_NAMES.map((name) => name.toLowerCase()));

	function isSystemMssqlDatabase(name: string): boolean {
		return CORE_SYSTEM_MSSQL_DATABASE_NAME_SET.has(name.trim().toLowerCase() as (typeof CORE_SYSTEM_MSSQL_DATABASE_NAMES)[number]);
	}

	function isDwInstanceMssqlDatabase(name: string): boolean {
		return DW_INSTANCE_MSSQL_DATABASE_NAME_SET.has(name.trim().toLowerCase());
	}

	// 🔍 SEARCH: "db-tree schema sort" — fxasp first so the primary MSSQL DB is immediately visible
	// CRITICAL for next agent:
	// 1) only affects render order; schemaObjects source data remains unchanged
	// 2) when multiple schemas/databases exist, pin fxasp first, then sort by schema/name
	function compareSchemaObjects(a: BackendSchemaObject, b: BackendSchemaObject): number {
		const aSchema = a.schema ?? '';
		const bSchema = b.schema ?? '';
		const aPriority = aSchema.toLowerCase() === 'fxasp' ? 0 : 1;
		const bPriority = bSchema.toLowerCase() === 'fxasp' ? 0 : 1;
		if (aPriority !== bPriority) return aPriority - bPriority;
		const schemaCompare = aSchema.localeCompare(bSchema);
		if (schemaCompare !== 0) return schemaCompare;
		return a.name.localeCompare(b.name);
	}

	function compareDatabaseNames(a: string, b: string): number {
		return a.localeCompare(b);
	}

	let tables = $derived(
		[...schemaObjects.filter((o) =>
			o.kind === 'table' &&
			(!q || o.name.toLowerCase().includes(q) || o.columns.some((c) => c.name.toLowerCase().includes(q)))
		)].sort(compareSchemaObjects)
	);
	let views = $derived(
		[...schemaObjects.filter((o) =>
			o.kind === 'view' &&
			(!q || o.name.toLowerCase().includes(q) || o.columns.some((c) => c.name.toLowerCase().includes(q)))
		)].sort(compareSchemaObjects)
	);
	// 🔍 SEARCH: "db-tree procedures derived" — MSSQL stored procedures show under Programmability / Stored Procedures
	// CRITICAL for next agent:
	// 1) Procedures reuse schema=DB name and obj_schema=SQL schema from the backend payload.
	// 2) Search matches procedure name and SQL schema label.
	// 3) Non-procedure objects are excluded here so P1 stays clean.
	let procedures = $derived(
		[...schemaObjects.filter((o) =>
			o.kind === 'procedure' &&
			(!q || o.name.toLowerCase().includes(q) || o.obj_schema.toLowerCase().includes(q))
		)].sort(compareSchemaObjects)
	);
	// 🔍 SEARCH: "db-tree mssql schema groups" — detects multi-DB mode; schema field = DB name from schema_for_database()
	// CRITICAL for next agent:
	// 1) group whenever more than one distinct schema/database name is present
	// 2) this avoids relying on a specific driver string and keeps multi-DB trees visible
	let isMultiSchema = $derived(
		new Set(schemaObjects.map((o) => o.schema).filter(Boolean)).size > 1
	);
	// 🔍 SEARCH: "db-tree mssql database folders" | "popup close guard" - render MSSQL as Databases → System databases/custom db instead of fake schema headers inside Tables/Views
	// CRITICAL for next agent:
	// 1) DW databases are a fixed ordered block after System databases.
	// 2) Custom DBs come after DW and are sorted alphabetically.
	// 3) do-not-break rule: non-MSSQL drivers keep the legacy flat Tables/Views/Saved Queries tree
	let isMssqlConnection = $derived(connectionDriver === 'mssql');
	let systemMssqlDatabaseNames = $derived.by(() => {
		if (!isMssqlConnection) return [];
		return [...CORE_SYSTEM_MSSQL_DATABASE_NAMES];
	});
	let dwMssqlDatabaseNames = $derived.by(() => {
		if (!isMssqlConnection) return [];
		const names = new Set<string>();
		for (const name of mssqlDatabaseNames) {
			if (isDwInstanceMssqlDatabase(name)) names.add(name);
		}
		for (const obj of schemaObjects) {
			if (obj.schema && isDwInstanceMssqlDatabase(obj.schema)) names.add(obj.schema);
		}
		return [...DW_INSTANCE_MSSQL_DATABASE_NAMES].filter((name) => names.has(name));
	});
	let customMssqlDatabaseNames = $derived.by(() => {
		if (!isMssqlConnection) return [];
		const names = new Set<string>();
		const listedCustomDbNames = new Set(
			mssqlDatabaseNames
				.filter((name) => !isSystemMssqlDatabase(name) && !isDwInstanceMssqlDatabase(name))
				.map((name) => name.toLowerCase())
		);
		for (const name of mssqlDatabaseNames) {
			if (!isSystemMssqlDatabase(name) && !isDwInstanceMssqlDatabase(name)) names.add(name);
		}
		// 🔍 SEARCH: "mssql db-name guard" | "ignore dbo fake database" - only trust schemaObjects as DB names when they match the real DB list
		// CRITICAL for next agent:
		// 1) MSSQL schemaObjects.schema should be the DATABASE name; obj_schema is the SQL schema like dbo.
		// 2) Guard against legacy/stale payloads where schema='dbo' so P1 does not render a fake dbo database folder.
		// 3) If mssql_list_databases is unavailable, fall back to schemaObjects so the tree still renders something.
		for (const obj of schemaObjects) {
			const schemaName = obj.schema?.trim();
			if (!schemaName || isSystemMssqlDatabase(schemaName) || isDwInstanceMssqlDatabase(schemaName)) continue;
			if (listedCustomDbNames.size > 0 && !listedCustomDbNames.has(schemaName.toLowerCase())) continue;
			names.add(schemaName);
		}
		return [...names].sort(compareDatabaseNames);
	});
	let topLevelMssqlDatabaseNames = $derived([...dwMssqlDatabaseNames, ...customMssqlDatabaseNames]);
	let mssqlTablesByDatabase = $derived.by(() => {
		const grouped = new Map<string, BackendSchemaObject[]>();
		for (const dbName of topLevelMssqlDatabaseNames) grouped.set(dbName, tables.filter((tbl) => tbl.schema === dbName));
		return grouped;
	});
	let mssqlViewsByDatabase = $derived.by(() => {
		const grouped = new Map<string, BackendSchemaObject[]>();
		for (const dbName of topLevelMssqlDatabaseNames) grouped.set(dbName, views.filter((view) => view.schema === dbName));
		return grouped;
	});
	// 🔍 SEARCH: "system stored procedures" | "dbo.dt_ subtree" - split MSSQL procedures into user + system groups
	// CRITICAL for next agent:
	// 1) Only `dbo.dt_*` procedures belong under the System Stored Procedures subtree.
	// 2) All other procedures must stay in the normal Stored Procedures list and keep existing open/right-click behavior.
	// 3) Grouping is display-only; object identity, selection, and routing stay on the original procedure nodes.
	function isSystemStoredProcedure(proc: BackendSchemaObject): boolean {
		return proc.obj_schema.trim().toLowerCase() === 'dbo' && /^dt_/i.test(proc.name.trim());
	}

	let mssqlProceduresByDatabase = $derived.by(() => {
		const grouped = new Map<string, BackendSchemaObject[]>();
		for (const dbName of topLevelMssqlDatabaseNames) grouped.set(dbName, procedures.filter((proc) => proc.schema === dbName));
		return grouped;
	});
	let mssqlUserProceduresByDatabase = $derived.by(() => {
		const grouped = new Map<string, BackendSchemaObject[]>();
		for (const dbName of topLevelMssqlDatabaseNames) grouped.set(dbName, procedures.filter((proc) => proc.schema === dbName && !isSystemStoredProcedure(proc)));
		return grouped;
	});
	let mssqlSystemProceduresByDatabase = $derived.by(() => {
		const grouped = new Map<string, BackendSchemaObject[]>();
		for (const dbName of topLevelMssqlDatabaseNames) grouped.set(dbName, procedures.filter((proc) => proc.schema === dbName && isSystemStoredProcedure(proc)));
		return grouped;
	});
	let useMssqlDatabaseTree = $derived(isMssqlConnection && (topLevelMssqlDatabaseNames.length > 0 || systemMssqlDatabaseNames.length > 0));

	$effect(() => {
		const reveal = bookmarkReveal;
		if (!reveal || reveal.connectionId !== connectionId) return;
		const dbName = reveal.databaseName?.trim();
		if (!dbName || connectionDriver !== 'mssql') return;
		// 🔍 SEARCH: "db-tree bookmark reveal"
		// CRITICAL for next agent:
		// 1) Bookmark reveal opens the MSSQL Databases tree to the target DB folder.
		// 2) Only expand; never auto-collapse other DBs or clear search/filter state.
		// 3) Keep tables group open because table bookmarks depend on it for immediate visibility.
		dbRootOpen = true;
		const nextCollapsedDbGroups = untrack(
			() => new Set([...collapsedDbGroups].filter((name) => name !== dbName))
		);
		const nextExpandedGroups = untrack(
			() => new Set([...expandedGroups, 'databases_root', `dbgroup:${dbName}:tables`])
		);
		collapsedDbGroups = nextCollapsedDbGroups;
		expandedGroups = nextExpandedGroups;
	});

	// 🔍 SEARCH: "db-tree close ctx on collapse" | "db-tree toggle root close menu"
	// CRITICAL for next agent:
	// 1) P1 collapse/expand actions must close the floating context menu immediately so it cannot stay orphaned on screen.
	// 2) Keep this in shared toggle helpers so MSSQL tree + legacy tree stay in sync.
	// 3) Safe behavior: close on BOTH expand and collapse, not only collapse.
	function closeCtxMenuOnTreeToggle(): void {
		closeCtxMenu();
	}

	function toggleDbRootOpen(): void {
		closeCtxMenuOnTreeToggle();
		dbRootOpen = !dbRootOpen;
	}

	function toggleDatabaseFolder(dbName: string) {
		closeCtxMenuOnTreeToggle();
		const next = new Set(collapsedDbGroups);
		next.has(dbName) ? next.delete(dbName) : next.add(dbName);
		collapsedDbGroups = next;
	}

	function isDatabaseFolderCollapsed(dbName: string): boolean {
		return !q && collapsedDbGroups.has(dbName);
	}

	function tableNodeKey(tbl: BackendSchemaObject): string {
		return `t:${tbl.schema}:${tbl.obj_schema}:${tbl.name}`;
	}

	function viewNodeKey(view: BackendSchemaObject): string {
		return `v:${view.schema}:${view.obj_schema}:${view.name}`;
	}

	// 🔍 SEARCH: "db-tree schema-qualified label" | "displayObjectLabel" - display-only MSSQL schema.name rows
	// CRITICAL for next agent:
	// 1) Display label only — selection ids, tab ids, and SQL operations keep bare objectName.
	// 2) Use obj_schema for the visible SQL schema prefix (dbo.Company).
	// 3) Do-not-break rule: non-MSSQL or missing obj_schema keeps the old plain name.
	function displayObjectLabel(name: string, sqlSchema = ''): string {
		const schemaName = sqlSchema.trim();
		return isMssqlConnection && schemaName ? `${schemaName}.${name}` : name;
	}

	function quoteTsqlIdentifier(value: string): string {
		return `[${value.replace(/\]/g, ']]')}]`;
	}

	// 🔍 SEARCH: "db-tree with database context" — prefix Query Lab scripts with USE [db] for MSSQL multi-DB actions
	// CRITICAL for next agent:
	// 1) Query Lab event only carries SQL text, so DB context must be embedded into the script itself.
	// 2) USE [db] is MSSQL-only; other drivers pass SQL through unchanged.
	// 3) Keep SQL schema qualification separate from database qualification.
	function withDatabaseContextSql(sql: string, schema = ''): string {
		const dbName = schema.trim();
		if (connectionDriver === 'mssql' && dbName) {
			return `USE ${quoteTsqlIdentifier(dbName)};\n${sql}`;
		}
		return sql;
	}

	function procedureQualifiedName(name: string, sqlSchema = ''): string {
		const schemaName = sqlSchema.trim() || 'dbo';
		return `${quoteTsqlIdentifier(schemaName)}.${quoteTsqlIdentifier(name)}`;
	}

	function openQueryLabSql(sql: string, schema = ''): void {
		window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: withDatabaseContextSql(sql, schema) }));
	}

	async function loadProcedureDefinitionToQueryLab(name: string, schema = '', sqlSchema = ''): Promise<void> {
		const safeProcName = name.replace(/'/g, "''");
		const safeSqlSchema = (sqlSchema || 'dbo').replace(/'/g, "''");
		const raw = await safeInvoke<{ columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null>(
			'db_query',
			{
				connectionId,
				sql: withDatabaseContextSql(`
					SELECT sm.definition AS definition
					FROM sys.procedures AS sp
					INNER JOIN sys.schemas AS sc ON sc.schema_id = sp.schema_id
					INNER JOIN sys.sql_modules AS sm ON sm.object_id = sp.object_id
					WHERE sc.name = '${safeSqlSchema}'
					  AND sp.name = '${safeProcName}';
				`, schema),
			},
			() => null,
		);
		const definition = String(raw?.rows?.[0]?.definition ?? '').trim();
		if (!definition) {
			openQueryLabSql(`-- Stored procedure definition not found for ${displayObjectLabel(name, sqlSchema)}.`, schema);
			return;
		}
		openQueryLabSql(definition.replace(/CREATE\s+PROCEDURE/i, 'CREATE OR ALTER PROCEDURE'), schema);
	}

	// 🔍 SEARCH: "db-tree column indent" | "db-tree column compact layout" - keep Columns subtree visually nested under the table label, not the outer tree gutter
	// CRITICAL for next agent:
	// 1) subgroup wrapper margin creates the requested 10px child offset from the table label block
	// 2) header rows and child rows must stay inside the same nested subtree so Columns/fields read as one unit
	// 3) do-not-break rule: keep both MSSQL and legacy table render paths using the same indentation + compact name/type pairing
	const MSSQL_TABLE_CHILDREN_WRAP_STYLE = 'margin-left: 46px;';
	const LEGACY_TABLE_CHILDREN_WRAP_STYLE = 'margin-left: 28px;';
	const COLUMN_GROUP_HEADER_STYLE = 'padding-left: 10px;';
	const COLUMN_GROUP_CHILD_STYLE = 'padding-left: 28px;';
	const TABLE_SUBGROUP_EMPTY_STYLE = 'padding-left: 23px;';

	function columnGroupKey(obj: BackendSchemaObject): string {
		return `col:${obj.schema}:${obj.obj_schema}:${obj.name}`;
	}

	function indexGroupKey(obj: BackendSchemaObject): string {
		return `idx:${obj.schema}:${obj.obj_schema}:${obj.name}`;
	}

	function triggerGroupKey(obj: BackendSchemaObject): string {
		return `trg:${obj.schema}:${obj.obj_schema}:${obj.name}`;
	}

	// 🔍 SEARCH: "db-tree index click" — PK shows toast, custom opens edit panel
	// CRITICAL for next agent:
	// 1) PK indexes are read-only — show an info snackbar instead of opening edit mode.
	// 2) Custom indexes: navigate to the Indexes tab and dispatch open-index event so WorkspaceIndexesPanel auto-opens the edit form.
	// 3) Do-not-break rule: always select the node regardless of origin.
	function handleIndexClick(idx: BackendSchemaIndex, tblName: string, tblSchema = '', tblObjSchema = ''): void {
		setSelectedNode(`index:${connectionId}:${tblName}:${idx.name}`);
		if (idx.origin === 'pk') {
			showSnackbar({ message: 'Primary Key index cannot be edited.', kind: 'info' });
		} else {
			openSubItemTab(tblName, 'indexes', tblSchema, tblObjSchema);
			window.dispatchEvent(new CustomEvent('db1hub:open-index', { detail: { dbId: connectionId, tableName: tblName, indexName: idx.name } }));
		}
	}

	// 🔍 SEARCH: "db-tree index sort" — keep PK indexes visible first in P1 tree
	// CRITICAL for next agent:
	// 1) Primary key indexes must sort before other indexes so the PK is easy to spot.
	// 2) Unique/partial flags are preserved; this is display-order only.
	// 3) Do-not-break rule: source payload stays untouched; clone before sorting.
	function sortTreeIndexes(indexes: BackendSchemaIndex[]): BackendSchemaIndex[] {
		const priority = (origin: string): number => origin === 'pk' ? 0 : origin === 'u' ? 1 : 2;
		return [...indexes].sort((a, b) => {
			const diff = priority(a.origin) - priority(b.origin);
			return diff !== 0 ? diff : a.name.localeCompare(b.name);
		});
	}

	// 🔍 SEARCH: "db-tree group header auto-scroll" | "toggleGroup opening scroll"
	// CRITICAL for next agent:
	// 1) Only scroll on collapsed → expanded transitions so closing groups never jumps the viewport.
	// 2) Use the clicked header element so scrollIntoView targets the tree scroller instead of guessing selectors.
	// 3) requestAnimationFrame lets the DOM apply the expanded block before the smooth scroll runs.
	function scrollGroupHeaderIntoView(el?: HTMLElement): void {
		if (!el) return;
		requestAnimationFrame(() => {
			el.scrollIntoView({ block: 'start', behavior: 'smooth' });
		});
	}

	function toggleGroup(g: string, el?: HTMLElement) {
		closeCtxMenuOnTreeToggle();
		const next = new Set(expandedGroups);
		const opening = !next.has(g);
		opening ? next.add(g) : next.delete(g);
		expandedGroups = next;
		if (opening) scrollGroupHeaderIntoView(el);
	}

	function toggleItem(key: string) {
		closeCtxMenuOnTreeToggle();
		// 🔍 SEARCH: "db-tree toggle item auto-expand"
		// CRITICAL for next agent:
		// 1) when a table row is first OPENED, auto-expand its Columns sub-group so the user
		//    immediately sees column list instead of just the empty Columns/Indexes/Triggers headers
		// 2) collapsing the table does NOT touch expandedSubGroups (preserves state on re-expand)
		const next = new Set(expandedItems);
		if (next.has(key)) {
			next.delete(key);
		} else {
			next.add(key);
			if (key.startsWith('t:')) {
				const sg = new Set(expandedSubGroups);
				const colKey = 'col:' + key.slice(2);
				sg.add(colKey);
				expandedSubGroups = sg;
			}
		}
		expandedItems = next;
	}

	function toggleSubGroup(key: string) {
		closeCtxMenuOnTreeToggle();
		const next = new Set(expandedSubGroups);
		next.has(key) ? next.delete(key) : next.add(key);
		expandedSubGroups = next;
	}

	// 🔍 SEARCH: "db-tree selected node highlight" — P1↔P2 sync
	// CRITICAL for next agent:
	// 1) sel is reactive to $selectedNodeId store — no local state needed
	// 2) isSelected() used directly in class bindings on tree row buttons
	function isSelected(kind: string, name: string): boolean {
		const s = $selectedNodeId;
		if (!s) return false;
		if (kind === 'db')     return s === `db:${connectionId}`;
		return s === `${kind}:${connectionId}:${name}`;
	}
	function isSelectedSub(kind: string, parent: string, name: string): boolean {
		return $selectedNodeId === `${kind}:${connectionId}:${parent}:${name}`;
	}

	// 🔍 SEARCH: "ctx-menu right-click suppress" — prevent the window click that fires right after contextmenu from immediately closing the menu
	let suppressNextClose = false;

	// CRITICAL for next agent: parentName holds parent table/view name for column/index/trigger items
	function onRightClick(e: MouseEvent, kind: string, name: string, parentName = '', schema = '', sqlSchema = '') {
		e.preventDefault();
		e.stopPropagation();
		suppressNextClose = true;
		ctxMenu = { x: e.clientX, y: e.clientY, kind, name, parentName, schema, sqlSchema };
	}

	function closeCtxMenu() {
		ctxMenu = null;
	}

	// 🔍 SEARCH: "db-tree scroll close ctx" | "p1 context menu scroll dismiss" - close floating menu when the tree list moves underneath it
	// CRITICAL for next agent:
	// 1) The P1 DB tree scroll container owns this behavior; scrolling the list must dismiss the fixed context menu immediately.
	// 2) Keep this separate from click/keyboard close logic so scrollbar drags and wheel scrolls both work.
	// 3) Do-not-break rule: only close the context menu here — never clear selection or expansion state on scroll.
	function closeCtxMenuOnTreeScroll(): void {
		if (!ctxMenu) return;
		closeCtxMenu();
	}

	function buildContextBookmarkEntry(menu: { kind: string; name: string; parentName: string; schema: string; sqlSchema: string }) {
		if (menu.kind === 'table') {
			return buildDb1HubBookmarkEntry({
				kind: 'table',
				connectionId,
				connectionLabel,
				databaseName: menu.schema?.trim() || undefined,
				sqlSchema: menu.sqlSchema?.trim() || undefined,
				name: menu.name,
			});
		}
		if (menu.kind === 'database') {
			const databaseName = menu.schema?.trim() || menu.name?.trim() || connectionLabel?.trim() || 'Database';
			return buildDb1HubBookmarkEntry({
				kind: 'database',
				connectionId,
				connectionLabel,
				databaseName,
				name: databaseName,
			});
		}
		return null;
	}

	let ctxBookmarkEntry = $derived.by(() => (ctxMenu ? buildContextBookmarkEntry(ctxMenu) : null));
	let ctxBookmarkExists = $derived.by(() => {
		const entry = ctxBookmarkEntry;
		if (!entry) return false;
		return bookmarkEntries.some((bookmark) => bookmark.path === entry.path);
	});

	function toggleContextBookmark(): void {
		const entry = ctxBookmarkEntry;
		if (!entry) return;
		if (ctxBookmarkExists) removeBookmark(entry.path);
		else addBookmark(entry);
		closeCtxMenu();
	}

	// 🔍 SEARCH: "db-tree select node" — P1 single-click selection (no tab)
	function selectNode(kind: 'db' | 'table' | 'view' | 'procedure', name: string): void {
		const nid = kind === 'db' ? `db:${connectionId}` : `${kind}:${connectionId}:${name}`;
		setSelectedNode(nid);
	}

	// 🔍 SEARCH: "scrollSpHeaderIntoView" — scrolls the Stored Procedures group header to the top when user selects a procedure
	function scrollSpHeaderIntoView(dbName: string): void {
		const escaped = CSS.escape(dbName);
		const el = document.querySelector<HTMLElement>(`[data-sp-header="${escaped}"]`);
		if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}

	// 🔍 SEARCH: "db-tree open tab" — P1 double-click opens P2 tab
	// CRITICAL for next agent: tables use openTableContext (all tabs); views/db use openNodeTab
	// schema = DB name; sqlSchema = SQL schema (dbo) — both stored so buildInitialSql can emit [db].[dbo].[tbl]
	function openTabFrom(kind: 'db' | 'table' | 'view' | 'procedure', name: string, schema = '', sqlSchema = ''): void {
		selectNode(kind, name);
		if (kind === 'table') {
			openTableContext(connectionId, name, 'query', schema || undefined, sqlSchema || undefined);
		} else if (kind === 'procedure') {
			openProcedureTab(connectionId, name, schema || undefined, sqlSchema || undefined);
		} else {
			openNodeTab({ kind, dbId: connectionId, objectName: name, schema: schema || undefined, sqlSchema: sqlSchema || undefined });
		}
	}

	// For column/index/trigger dblclick: open the PARENT TABLE's tab at the relevant view
	function openSubItemTab(parentName: string, view: 'structure' | 'indexes' | 'ddl', schema = '', sqlSchema = ''): void {
		selectNode('table', parentName);
		openNodeTab({ kind: 'table', dbId: connectionId, objectName: parentName, view, schema: schema || undefined, sqlSchema: sqlSchema || undefined });
	}

	// 🔍 SEARCH: "db-tree context menu actions"
	function ctxAction(action: string) {
		if (!ctxMenu) return;
		const { kind, name, parentName } = ctxMenu;
		const schema = ctxMenu?.schema ?? '';
		const sqlSchema = ctxMenu?.sqlSchema ?? '';
		const qd = (s: string) => `"${s.replace(/"/g, '""')}"`;
		const qm = (s: string) => `[${s.replace(/]/g, ']]')}]`;
		const q = (s: string) => connectionDriver === 'mssql' ? qm(s) : qd(s);
		if (action === 'open_data') {
			if (kind === 'table') { selectNode('table', name); openTableContext(connectionId, name, 'data', schema || undefined, sqlSchema || undefined); }
			else if (kind === 'view') openTabFrom('view', name);
		} else if (action === 'edit_data') {
			if (kind === 'table') { selectNode('table', name); openTableContext(connectionId, name, 'data', schema || undefined, sqlSchema || undefined); }
		} else if (action === 'open_structure') {
			if (kind === 'table') { selectNode('table', name); openTableContext(connectionId, name, 'structure', schema || undefined, sqlSchema || undefined); }
			else if (kind === 'column') { selectNode('table', parentName); openTableContext(connectionId, parentName, 'structure', schema || undefined, sqlSchema || undefined); }
		} else if (action === 'open_ddl') {
			const tgt = kind === 'table' || kind === 'view' ? kind : 'table';
			const tgtName = (kind === 'index' || kind === 'trigger' || kind === 'column') ? parentName : name;
			openNodeTab({ kind: tgt, dbId: connectionId, objectName: tgtName, view: 'ddl', schema: schema || undefined, sqlSchema: sqlSchema || undefined });
		} else if (action === 'open_indexes') {
			const tgtName = kind === 'index' ? parentName : name;
			openNodeTab({ kind: 'table', dbId: connectionId, objectName: tgtName, view: 'indexes', schema: schema || undefined, sqlSchema: sqlSchema || undefined });
		} else if (action === 'open_properties') {
			openNodeTab({ kind: 'db', dbId: connectionId, objectName: '' });
		} else if (action === 'select') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `SELECT * FROM "${name}" LIMIT 50;` }));
		} else if (action === 'count' && kind === 'table') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `SELECT COUNT(*) FROM "${name}";` }));
		} else if (action === 'gen_update' && kind === 'table') {
			const obj = schemaObjects.find((o) => o.name === name && o.kind === 'table');
			const setCols = obj?.columns.map((c) => `"${c.name}" = ?`).join(',\n    ') ?? 'col = ?';
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `UPDATE "${name}"\nSET ${setCols}\nWHERE -- add condition;` }));
		} else if (action === 'gen_delete' && kind === 'table') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `DELETE FROM "${name}"\nWHERE -- add condition;` }));
		} else if (action === 'gen_create') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `SELECT sql FROM sqlite_master WHERE type='table' AND name='${name.replace(/'/g, "''")}';` }));
		} else if (action === 'gen_drop') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `DROP TABLE IF EXISTS "${name}";` }));
		} else if (action === 'drop') {
			// 🔍 SEARCH: "db-tree drop confirm" — set dialog instead of executing DROP immediately
			const dropSql = kind === 'table' ? `DROP TABLE IF EXISTS "${name}";`
				: kind === 'view'    ? `DROP VIEW IF EXISTS "${name}";`
				: kind === 'index'
					? (connectionDriver === 'mssql'
						? withDatabaseContextSql(`DROP INDEX ${q(name)} ON ${(sqlSchema ? `${q(sqlSchema)}.` : '')}${q(parentName)};`, schema)
						: `DROP INDEX IF EXISTS "${name}";`)
				: kind === 'trigger'
					? (connectionDriver === 'mssql'
						? withDatabaseContextSql(`DROP TRIGGER IF EXISTS ${(sqlSchema ? `${q(sqlSchema)}.` : '')}${q(name)};`, schema)
						: `DROP TRIGGER IF EXISTS "${name}";`)
				: '';
			if (dropSql) {
				if (skipDropConfirm) {
					if (kind === 'table') pendingNextSelect = computeNextTable(name);
					closeCtxMenu();
					void safeInvoke('db_query', { connectionId, sql: dropSql }, () => null).then(() => {
						void loadSchema(connectionId, true);
						window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
					});
					return;
				}
				doNotAskAgain = false;
				if (kind === 'table') pendingNextSelect = computeNextTable(name);
				confirmDialog = { action, kind, name, parentName, sql: dropSql };
				closeCtxMenu();
				return;
			}
		} else if (action === 'erase_data' && kind === 'table') {
			const sql = `DELETE FROM "${name}";`;
			doNotAskAgain = false;
			confirmDialog = { action: 'erase_data', kind: 'table', name, parentName: '', sql };
			closeCtxMenu();
			return;
		} else if (action === 'export_data') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `SELECT * FROM "${name}";` }));
		} else if (action === 'import_data') {
			window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `-- Import: paste INSERT statements for "${name}" here` }));
		} else if (action === 'rename' && kind === 'table') {
			const newName = prompt(`Rename table "${name}" to:`);
			if (newName && newName.trim() && newName.trim() !== name) {
				void safeInvoke('db_query', { connectionId, sql: `ALTER TABLE "${name}" RENAME TO "${newName.trim()}";` }, () => null).then(() => {
					void loadSchema(connectionId, true);
					window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
				});
			}
		} else if (action === 'duplicate' && kind === 'table') {
			const newName = prompt(`Duplicate "${name}" as:`, `${name}_copy`);
			if (newName && newName.trim()) {
				const sql = `CREATE TABLE "${newName.trim()}" AS SELECT * FROM "${name}";`;
				void safeInvoke('db_query', { connectionId, sql }, () => null).then(() => {
					void loadSchema(connectionId, true);
					window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
				});
			}
		} else if (action === 'copy_name') {
			navigator.clipboard.writeText(name).catch(() => {});
		} else if (action === 'copy_full_name') {
			const full = parentName ? `"${parentName}"."${name}"` : `"${name}"`;
			navigator.clipboard.writeText(full).catch(() => {});
		} else if (action === 'new_query') {
			openTableContext(connectionId, name, 'query', schema || undefined, sqlSchema || undefined);
		} else if (action === 'new_table_procedure' && kind === 'table') {
			// 🔍 SEARCH: "new_table_procedure" | "insert sp from table ctx"
			// CRITICAL for next agent:
			// 1) This opens the existing table-context SP tab, not the full standalone Create Procedure designer.
			// 2) The SP tab is pre-seeded with the Insert record template; WorkspaceSpPanel already selects all table columns by default.
			// 3) `spInitKey` forces reseeding/remount even if the same table SP tab already exists and was previously edited.
			selectNode('table', name);
			openTableContext(connectionId, name, 'sp', schema || undefined, sqlSchema || undefined, {
				spTemplateId: 'insert-record',
				spInitKey: crypto.randomUUID(),
			});
		} else if (action === 'insert' && kind === 'table') {
			const obj = schemaObjects.find((o) => o.name === name && o.kind === 'table');
			if (obj && obj.columns.length > 0) {
				const cols = obj.columns.map((c) => `"${c.name}"`).join(', ');
				const vals = obj.columns.map(() => '?').join(', ');
				window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `INSERT INTO "${name}" (${cols})\nVALUES (${vals});` }));
			} else {
				window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: `INSERT INTO "${name}" VALUES ();` }));
			}
		} else if (action === 'create_index' && kind === 'table') {
			// 🔍 SEARCH: "db-tree create index event" — opens CreateIndexPanel via event so IndexesPanel hosts the modal
			window.dispatchEvent(new CustomEvent('db1hub:create-index', { detail: { dbId: connectionId, tableName: name } }));
			// Also open the Indexes tab so the drawer appears over it
			openTableContext(connectionId, name, 'indexes', schema || undefined, sqlSchema || undefined);
			closeCtxMenu();
			return;
		} else if (action === 'create_trigger' && kind === 'table') {
			// 🔍 SEARCH: "db-tree create trigger event" — opens CreateTriggerPanel via event so TriggersPanel hosts the modal
			window.dispatchEvent(new CustomEvent('db1hub:create-trigger', { detail: { dbId: connectionId, tableName: name } }));
			openTableContext(connectionId, name, 'triggers', schema || undefined, sqlSchema || undefined);
			closeCtxMenu();
			return;
		} else if (action === 'generate_test_data' && kind === 'table') {
			// 🔍 SEARCH: "db-tree generate test data" | "open test-data panel"
			// CRITICAL for next agent:
			// 1) This opens a dedicated table-scoped Test Data tab without resetting the whole table context set.
			// 2) MSSQL database/schema context must ride along so generated scripts target the correct [db].[schema].[table].
			// 3) Menu item is rendered only for MSSQL table nodes.
			selectNode('table', name);
			openTableViewTab(connectionId, name, 'test-data', schema || undefined, sqlSchema || undefined);
			closeCtxMenu();
			return;
		} else if (action === 'new_table') {
			// 🔍 SEARCH: "db-tree new table action" — opens CreateTablePanel as a P2 tab
			// CRITICAL for next agent: for MSSQL keep both DB name (schema) and SQL schema (sqlSchema) when opening New Table.
			openCreateTableTab(connectionId, schema || undefined, sqlSchema || undefined);
		} else if (action === 'new_procedure') {
			openCreateSpTab(connectionId, schema || undefined, sqlSchema || 'dbo');
		} else if (action === 'edit_procedure' && kind === 'procedure') {
			selectNode('procedure', name);
			openProcedureTab(connectionId, name, schema || undefined, sqlSchema || undefined);
		} else if (action === 'run_procedure' && kind === 'procedure') {
			openQueryLabSql(`EXEC ${procedureQualifiedName(name, sqlSchema)};`, schema);
		} else if (action === 'open_definition' && kind === 'procedure') {
			void loadProcedureDefinitionToQueryLab(name, schema, sqlSchema);
			closeCtxMenu();
			return;
		} else if (action === 'script_create_or_alter' && kind === 'procedure') {
			void loadProcedureDefinitionToQueryLab(name, schema, sqlSchema);
			closeCtxMenu();
			return;
		} else if (action === 'script_drop' && kind === 'procedure') {
			openQueryLabSql(`DROP PROCEDURE IF EXISTS ${procedureQualifiedName(name, sqlSchema)};`, schema);
		} else if (action === 'script_exec' && kind === 'procedure') {
			openQueryLabSql(`EXEC ${procedureQualifiedName(name, sqlSchema)};`, schema);
		} else if (action === 'rename_procedure' && kind === 'procedure') {
			const newName = prompt(`Rename procedure "${displayObjectLabel(name, sqlSchema)}" to:`, name);
			if (newName && newName.trim() && newName.trim() !== name) {
				const safeNewName = newName.trim().replace(/'/g, "''");
				const oldQualified = `${sqlSchema || 'dbo'}.${name}`.replace(/'/g, "''");
				void safeInvoke('db_query', {
					connectionId,
					sql: withDatabaseContextSql(`EXEC sp_rename '${oldQualified}', '${safeNewName}';`, schema),
				}, () => null).then(() => {
					void loadSchema(connectionId, true);
					window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
				});
			}
		} else if (action === 'new_view') {
			// 🔍 SEARCH: "db-tree new view action" — opens CreateViewPanel as a P2 tab
			openCreateViewTab(connectionId);
		} else if (action === 'close_db') {
			// 🔍 SEARCH: "db-tree close database" — disconnect backend pool, remove from store, close P2 tabs
			void safeInvoke('db_disconnect', { connectionId }, () => null);
			removeConnection(connectionId);
			invalidateForDb(connectionId);
		} else if (action === 'refresh') {
			void loadSchema(connectionId, true);
		} else if (action === 'refresh_databases') {
			void loadDatabasesOnly(connectionId);
		} else if (action === 'refresh_tables') {
			void loadTablesOnly(connectionId, schema || '');
		}
		if (action === 'drop' && kind === 'procedure') {
			const dropSql = withDatabaseContextSql(`DROP PROCEDURE IF EXISTS ${procedureQualifiedName(name, sqlSchema)};`, schema);
			if (skipDropConfirm) {
				closeCtxMenu();
				void safeInvoke('db_query', { connectionId, sql: dropSql }, () => null).then(() => {
					void loadSchema(connectionId, true);
					window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
				});
				return;
			}
			doNotAskAgain = false;
			confirmDialog = { action, kind, name, parentName, sql: dropSql };
			closeCtxMenu();
			return;
		}
		closeCtxMenu();
	}

	// 🔍 SEARCH: "db-tree generate sql submenu" — tracks hover open state
	let sqlSubOpen = $state(false);

	// 🔍 SEARCH: "db-tree confirm execute" — user confirmed a danger action
	async function executeConfirmed() {
		if (!confirmDialog) return;
		if (doNotAskAgain) {
			skipDropConfirm = true;
			void db1hub.saveSettings({ skipDropConfirm: true });
		}
		const sql = confirmDialog.sql;
		// pendingNextSelect already set in ctxAction when confirmDialog was opened
		confirmDialog = null;
		await safeInvoke('db_query', { connectionId, sql }, () => null);
		void loadSchema(connectionId, true);
		window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
	}

	function dropTableInline(name: string) {
		const sql = `DROP TABLE IF EXISTS "${name}";`;
		pendingNextSelect = computeNextTable(name);
		if (skipDropConfirm) {
			void safeInvoke('db_query', { connectionId, sql }, () => null).then(() => {
				void loadSchema(connectionId, true);
				window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: connectionId }));
			});
			return;
		}
		doNotAskAgain = false;
		confirmDialog = { action: 'drop', kind: 'table', name, parentName: '', sql };
	}
</script>

<svelte:window
	onclick={() => {
		if (suppressNextClose) { suppressNextClose = false; return; }
		closeCtxMenu();
	}}
	onkeydown={(e) => {
		// 🔍 SEARCH: "db-tree esc close ctx" | "db-tree ctrl-a guard" — keyboard close menu + block text-select
		// CRITICAL for next agent:
		// 1) Escape closes context menu if open; does NOT bubble to parent
		// 2) Ctrl+A suppressed to prevent full-page text selection when P1 is focused
		if (e.key === 'Escape' && ctxMenu) { e.stopPropagation(); closeCtxMenu(); return; }
		if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); }
	}}
/>

<div
	class="db-tree flex flex-col text-sm select-none overflow-y-auto h-full py-0.5"
	role="tree"
	tabindex="-1"
	onscroll={closeCtxMenuOnTreeScroll}
	oncontextmenu={(e) => { if (hideRoot) onRightClick(e, 'database', connectionLabel || 'Database', ''); }}
>
	{#if !connectionId}
		<p class="px-3 py-2 text-xs opacity-40 italic">No active connection</p>
	{:else}
		{#if !hideRoot}
			<!-- DB root node -->
			<div class="group/root flex items-center px-1 py-0.5 hover:bg-base-300 rounded"
				role="group"
				oncontextmenu={(e) => onRightClick(e, 'database', connectionLabel || 'Database', '')}>
				<!-- 🔍 SEARCH: "db1hub chevron" - chevron-only: expand/collapse, no tab open -->
				<button
					class="flex items-center justify-center shrink-0 w-4 h-5"
					onclick={toggleDbRootOpen}
					aria-label="Toggle database {connectionLabel}"
				>
					<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {dbRootOpen ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
				</button>
				<!-- Name area: single-click selects, double-click opens Properties tab -->
				<button
					class="flex items-center gap-1 flex-1 text-left min-w-0 overflow-hidden rounded {isSelected('db', '') ? 'bg-primary/10 text-primary' : ''}"
					onclick={() => selectNode('db', '')}
					ondblclick={() => openTabFrom('db', '')}
					aria-label="{connectionLabel || 'Database'}"
				>
					<!-- DB cylinder icon -->
					<svg class="w-3.5 h-3.5 shrink-0 text-primary opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<ellipse cx="12" cy="5" rx="9" ry="3"/>
						<path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/>
						<path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6"/>
					</svg>
					<span class="truncate text-sm font-medium ml-1">{connectionLabel || 'Database'}</span>
					{#if connectionDriver}
						<span class="text-xs opacity-40 shrink-0 ml-1">({connectionDriver})</span>
					{/if}
				</button>
				<!-- Refresh button — hover-only on root row -->
				<button
					class="shrink-0 opacity-0 group-hover/root:opacity-50 hover:!opacity-90 btn btn-ghost btn-xs px-0.5 min-h-0 h-5"
					onclick={(e) => { e.stopPropagation(); loadSchema(connectionId, true); }}
					disabled={loading || !connectionId}
					title="Refresh schema"
					aria-label="Refresh schema"
				>⟳</button>
			</div>
		{/if}

		{#if showTreeBody}
			{#if connectionStatus === 'error'}
				<div class="pl-5 py-2">
					<p class="text-xs text-error">{connectionError || 'Connection open failed.'}</p>
				</div>
			{:else if connectionStatus !== 'connected'}
				<div class="flex items-center gap-2 pl-5 py-2 opacity-60">
					<span class="loading loading-spinner loading-xs"></span>
					<span class="text-xs">Opening connection…</span>
				</div>
			{:else if loading}
				<div class="flex items-center gap-2 pl-5 py-2 opacity-60">
					<span class="loading loading-spinner loading-xs"></span>
					<span class="text-xs">Loading…</span>
				</div>
			{:else if loadError}
				<p class="pl-5 py-1 text-xs text-error">{loadError}</p>
			{:else if schemaObjects.length === 0}
				<p class="pl-5 py-1 text-xs opacity-40 italic">No schema objects found.</p>
			{:else}
				{#if useMssqlDatabaseTree}
					<button
						class="w-full flex items-center gap-1 pl-4 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
						onclick={(e) => toggleGroup('databases_root', e.currentTarget as HTMLElement)}
						oncontextmenu={(e) => onRightClick(e, 'databases_group', 'Databases', '', '', '')}
						aria-label="Toggle Databases group"
					>
						<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has('databases_root') ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
						<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6"/>
						</svg>
						<span class="text-xs font-semibold opacity-60 ml-0.5">Databases</span>
						<span class="ml-auto badge badge-ghost badge-xs">{systemMssqlDatabaseNames.length + topLevelMssqlDatabaseNames.length}</span>
					</button>

					{#if expandedGroups.has('databases_root')}
						{#if systemMssqlDatabaseNames.length > 0}
							<button
								class="w-full flex items-center gap-1 pl-7 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
								onclick={(e) => toggleGroup('system_databases', e.currentTarget as HTMLElement)}
								aria-label="Toggle System databases group"
							>
								<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has('system_databases') ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
								<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6"/>
								</svg>
								<span class="text-xs font-semibold opacity-60 ml-0.5">System databases</span>
								<span class="ml-auto badge badge-ghost badge-xs">{systemMssqlDatabaseNames.length}</span>
							</button>
							{#if expandedGroups.has('system_databases')}
								{#each systemMssqlDatabaseNames as systemDb (systemDb)}
									<div class="flex items-center gap-1 pl-10 pr-2 py-0.5 opacity-70 rounded">
										<svg class="w-3 h-3 shrink-0 opacity-40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6"/>
										</svg>
										<span class="truncate text-sm">{systemDb}</span>
									</div>
								{/each}
							{/if}
						{/if}

						{#each topLevelMssqlDatabaseNames as dbName (dbName)}
							{@const dbTables = mssqlTablesByDatabase.get(dbName) ?? []}
							{@const dbViews = mssqlViewsByDatabase.get(dbName) ?? []}
							{@const dbProcedures = mssqlProceduresByDatabase.get(dbName) ?? []}
							{@const dbUserProcedures = mssqlUserProceduresByDatabase.get(dbName) ?? []}
							{@const dbSystemProcedures = mssqlSystemProceduresByDatabase.get(dbName) ?? []}
							<button
								class="w-full flex items-center gap-1 pl-7 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
								onclick={() => toggleDatabaseFolder(dbName)}
								oncontextmenu={(e) => onRightClick(e, 'database', dbName, '', dbName, '')}
								aria-label="Toggle {dbName} database"
							>
								<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {isDatabaseFolderCollapsed(dbName) ? '' : 'rotate-90'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
								<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6"/>
								</svg>
								<span class="truncate text-sm font-medium ml-0.5">{dbName}</span>
							</button>

							{#if !isDatabaseFolderCollapsed(dbName)}
								<button
									class="w-full flex items-center gap-1 pl-10 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
									onclick={(e) => toggleGroup(`dbgroup:${dbName}:tables`, e.currentTarget as HTMLElement)}
									oncontextmenu={(e) => onRightClick(e, 'tables_group', 'Tables', '', dbName, '')}
									aria-label="Toggle {dbName} tables group"
								>
									<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has(`dbgroup:${dbName}:tables`) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
									<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/></svg>
									<span class="text-xs font-semibold opacity-60 ml-0.5">Tables</span>
									<span class="ml-auto badge badge-ghost badge-xs">{dbTables.length}</span>
								</button>
								{#if expandedGroups.has(`dbgroup:${dbName}:tables`)}
									{#each dbTables as tbl (tableNodeKey(tbl))}
										{@const tableKey = tableNodeKey(tbl)}
										{@const colKey = columnGroupKey(tbl)}
										{@const idxKey = indexGroupKey(tbl)}
										{@const trgKey = triggerGroupKey(tbl)}
										{@const sortedIndexes = sortTreeIndexes(tbl.indexes ?? [])}
										<div class="w-full flex items-center gap-2 hover:bg-base-300 rounded group/tblrow" role="group" oncontextmenu={(e) => onRightClick(e, 'table', tbl.name, '', tbl.schema, tbl.obj_schema)}>
											<button class="flex items-center justify-center shrink-0 pl-12 w-9 h-5" onclick={() => toggleItem(tableKey)} aria-label="Toggle table {tbl.name}">
												<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedItems.has(tableKey) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
											</button>
											<button class="flex items-center gap-1 flex-1 min-w-0 pr-2 py-0.5 text-left rounded {isSelected('table', tbl.name) ? 'bg-primary/10 text-primary' : ''}" onclick={() => selectNode('table', tbl.name)} ondblclick={() => openTabFrom('table', tbl.name, tbl.schema, tbl.obj_schema)} aria-label="{tbl.name}">
												<svg class="w-3 h-3 shrink-0 text-primary opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/></svg>
												<span class="truncate flex-1 text-sm ml-0.5">{displayObjectLabel(tbl.name, tbl.obj_schema)}</span>
											</button>
										</div>
										{#if expandedItems.has(tableKey)}
											<div class="flex flex-col pr-2" style={MSSQL_TABLE_CHILDREN_WRAP_STYLE}>
												<!-- 🔍 SEARCH: "db-tree columns subgroup" | "db-tree column indent" - keep Columns nested under the table label with a compact field/type row layout -->
												<!-- CRITICAL for next agent:
												1) group header begins 10px inside the table-child subtree, not from the outer tree gutter.
												2) child rows stay under the Columns header and keep name/type visually paired.
												3) do-not-break rule: mirror any spacing tweak in the legacy tree block below. -->
												<button class="w-full flex items-center gap-1 pr-2 py-px hover:bg-base-300 rounded text-left" style={COLUMN_GROUP_HEADER_STYLE} onclick={() => toggleSubGroup(colKey)} aria-label="Toggle columns for {tbl.name}">
													<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedSubGroups.has(colKey) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
													<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M12 3v18"/></svg>
													<span class="text-xs opacity-60 ml-0.5">Columns</span>
													<span class="ml-auto badge badge-ghost badge-xs">{tbl.columns.length}</span>
												</button>
												{#if expandedSubGroups.has(colKey)}
													{#each tbl.columns as col (col.name)}
														<button class="flex items-center gap-1 pr-2 py-px text-sm hover:bg-base-300 rounded w-full text-left {isSelectedSub('column', tbl.name, col.name) ? 'bg-primary/10 text-primary' : ''}" style={COLUMN_GROUP_CHILD_STYLE} onclick={() => setSelectedNode(`column:${connectionId}:${tbl.name}:${col.name}`)} ondblclick={() => openSubItemTab(tbl.name, 'structure', tbl.schema, tbl.obj_schema)} oncontextmenu={(e) => onRightClick(e, 'column', col.name, tbl.name, tbl.schema, tbl.obj_schema)} aria-label="{col.name}">
															{#if col.is_primary}<span class="text-xs font-bold text-warning shrink-0">PK</span>{/if}
															<svg class="w-3 h-3 shrink-0 opacity-40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/></svg>
															<div class="flex items-center gap-2 min-w-0 flex-1">
																<span class="truncate min-w-0">{col.name}</span>
																<span class="font-mono text-xs opacity-60 shrink-0">{col.data_type}</span>
															</div>
														</button>
													{/each}
												{/if}

												{#if sortedIndexes.length > 0}
													<button class="w-full flex items-center gap-1 pr-2 py-px hover:bg-base-300 rounded text-left" style={COLUMN_GROUP_HEADER_STYLE} onclick={() => toggleSubGroup(idxKey)} aria-label="Toggle indexes for {tbl.name}">
														<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedSubGroups.has(idxKey) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
														<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 10h16M4 14h10M4 18h6"/></svg>
														<span class="text-xs opacity-60 ml-0.5">Indexes</span>
														<span class="ml-auto badge badge-ghost badge-xs">{sortedIndexes.length}</span>
													</button>
													{#if expandedSubGroups.has(idxKey)}
														{#each sortedIndexes as idx (idx.name)}
															<button class="flex items-center gap-1 pr-2 py-px w-full text-left hover:bg-base-300 rounded {isSelectedSub('index', tbl.name, idx.name) ? 'bg-primary/10 text-primary' : ''}" style={COLUMN_GROUP_CHILD_STYLE} onclick={() => handleIndexClick(idx, tbl.name, tbl.schema, tbl.obj_schema)} oncontextmenu={(e) => onRightClick(e, 'index', idx.name, tbl.name, tbl.schema, tbl.obj_schema)} aria-label="Index {idx.name}">
																<span class="text-xs opacity-40">⊙</span>
																<span class="truncate flex-1 text-sm">{idx.name}</span>
																{#if idx.origin === 'pk'}<svg class="w-3 h-3 shrink-0 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="17" r="4"/><path d="M10.85 13.15l8.15-8.15 2 2-1 1 1 1-2 2-1-1-2 1"/></svg>{/if}
																{#if idx.unique}<span class="text-xs text-accent opacity-60">U</span>{/if}
																{#if idx.partial}<span class="text-xs opacity-40">P</span>{/if}
															</button>
														{/each}
													{/if}
												{:else}
													<div class="flex items-center gap-1 pr-2 py-px opacity-40" style={TABLE_SUBGROUP_EMPTY_STYLE}>
														<span class="w-3"></span>
														<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 10h16M4 14h10M4 18h6"/></svg>
														<span class="text-xs ml-0.5">Indexes</span>
													</div>
												{/if}

												{#if tbl.triggers && tbl.triggers.length > 0}
													<button class="w-full flex items-center gap-1 pr-2 py-px hover:bg-base-300 rounded text-left" style={COLUMN_GROUP_HEADER_STYLE} onclick={() => toggleSubGroup(trgKey)} aria-label="Toggle triggers for {tbl.name}">
														<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedSubGroups.has(trgKey) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
														<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
														<span class="text-xs opacity-60 ml-0.5">Triggers</span>
														<span class="ml-auto badge badge-ghost badge-xs">{tbl.triggers.length}</span>
													</button>
													{#if expandedSubGroups.has(trgKey)}
														{#each tbl.triggers as trg (trg.name)}
															<button class="flex items-center gap-1 pr-2 py-px w-full text-left hover:bg-base-300 rounded {isSelectedSub('trigger', tbl.name, trg.name) ? 'bg-primary/10 text-primary' : ''}" style={COLUMN_GROUP_CHILD_STYLE} onclick={() => setSelectedNode(`trigger:${connectionId}:${tbl.name}:${trg.name}`)} ondblclick={() => openSubItemTab(tbl.name, 'ddl', tbl.schema, tbl.obj_schema)} oncontextmenu={(e) => onRightClick(e, 'trigger', trg.name, tbl.name, tbl.schema, tbl.obj_schema)} aria-label="Trigger {trg.name}">
																<span class="text-xs opacity-40">⚡</span>
																<span class="truncate flex-1 text-sm">{trg.name}</span>
																<span class="text-xs opacity-40 shrink-0">{trg.timing} {trg.event}</span>
															</button>
														{/each}
													{/if}
												{/if}
											</div>
										{/if}
									{/each}
								{/if}

								<button
									class="w-full flex items-center gap-1 pl-10 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
									onclick={(e) => toggleGroup(`dbgroup:${dbName}:views`, e.currentTarget as HTMLElement)}
									aria-label="Toggle {dbName} view group"
								>
									<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has(`dbgroup:${dbName}:views`) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
									<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
									<span class="text-xs font-semibold opacity-60 ml-0.5">View</span>
									<span class="ml-auto badge badge-ghost badge-xs">{dbViews.length}</span>
								</button>
								{#if expandedGroups.has(`dbgroup:${dbName}:views`)}
									{#each dbViews as v (viewNodeKey(v))}
										{@const viewKey = viewNodeKey(v)}
										<div class="w-full flex items-center hover:bg-base-300 rounded" role="group" oncontextmenu={(e) => onRightClick(e, 'view', v.name, '', v.schema, v.obj_schema)}>
											<button class="flex items-center justify-center shrink-0 pl-12 w-9 h-5" onclick={() => toggleItem(viewKey)} aria-label="Toggle view {v.name}">
												<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedItems.has(viewKey) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
											</button>
											<button class="flex items-center gap-1 flex-1 min-w-0 pr-2 py-0.5 text-left rounded {isSelected('view', v.name) ? 'bg-primary/10 text-primary' : ''}" onclick={() => selectNode('view', v.name)} ondblclick={() => openTabFrom('view', v.name, v.schema, v.obj_schema)} aria-label="{v.name}">
												<svg class="w-3 h-3 shrink-0 text-secondary opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
												<span class="truncate flex-1 text-sm ml-0.5">{displayObjectLabel(v.name, v.obj_schema)}</span>
											</button>
										</div>
										{#if expandedItems.has(viewKey)}
											{#each v.columns as col (col.name)}
												<button class="flex items-center gap-1 pl-16 pr-2 py-px text-sm hover:bg-base-300 rounded w-full text-left" onclick={() => setSelectedNode(`column:${connectionId}:${v.name}:${col.name}`)} ondblclick={() => openTabFrom('view', v.name, v.schema, v.obj_schema)} oncontextmenu={(e) => onRightClick(e, 'column', col.name, v.name)} aria-label="{col.name}">
													<span class="truncate flex-1">{col.name}</span>
													<span class="font-mono text-xs opacity-60 shrink-0">{col.data_type}</span>
												</button>
											{/each}
										{/if}
									{/each}
								{/if}

								<button
									class="w-full flex items-center gap-1 pl-10 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
									onclick={(e) => toggleGroup(`dbgroup:${dbName}:programmability`, e.currentTarget as HTMLElement)}
									oncontextmenu={(e) => onRightClick(e, 'programmability_group', 'Programmability', '', dbName, 'dbo')}
									aria-label="Toggle {dbName} programmability"
								>
									<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has(`dbgroup:${dbName}:programmability`) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
									<span class="text-xs font-semibold opacity-60 ml-4">Programmability</span>
								</button>
								{#if expandedGroups.has(`dbgroup:${dbName}:programmability`)}
									<button
										class="w-full flex items-center gap-1 pl-14 pr-2 py-px hover:bg-base-300 rounded text-left"
										data-sp-header={dbName}
										onclick={(e) => toggleGroup(`dbgroup:${dbName}:procedures`, e.currentTarget as HTMLElement)}
										oncontextmenu={(e) => onRightClick(e, 'procedures_group', 'Stored Procedures', '', dbName, 'dbo')}
										aria-label="Toggle {dbName} stored procedures"
									>
										<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has(`dbgroup:${dbName}:procedures`) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
										<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>
										<span class="text-xs opacity-60 ml-0.5">Stored Procedures</span>
										<span class="ml-auto badge badge-ghost badge-xs">{dbProcedures.length}</span>
									</button>
									{#if expandedGroups.has(`dbgroup:${dbName}:procedures`)}
										{#if dbProcedures.length === 0}
											<div class="pl-[72px] pr-2 py-px text-xs opacity-40 italic">No stored procedures found.</div>
										{:else}
											{#each dbUserProcedures as proc (`${proc.schema}:${proc.obj_schema}:${proc.name}`)}
												<div class="w-full flex items-center hover:bg-base-300 rounded" role="group" oncontextmenu={(e) => onRightClick(e, 'procedure', proc.name, '', proc.schema, proc.obj_schema)}>
													<button class="flex items-center gap-1 flex-1 min-w-0 pl-[72px] pr-2 py-px text-left rounded {isSelected('procedure', proc.name) ? 'bg-primary/10 text-primary' : ''}" onclick={() => { selectNode('procedure', proc.name); scrollSpHeaderIntoView(proc.schema); }} ondblclick={() => openTabFrom('procedure', proc.name, proc.schema, proc.obj_schema)} aria-label="{proc.name}">
														<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>
														<span class="truncate text-sm">{displayObjectLabel(proc.name, proc.obj_schema)}</span>
													</button>
												</div>
											{/each}
											{#if dbSystemProcedures.length > 0}
												<button
													class="w-full flex items-center gap-1 pl-[72px] pr-2 py-px hover:bg-base-300 rounded text-left"
													onclick={(e) => toggleGroup(`dbgroup:${dbName}:system_procedures`, e.currentTarget as HTMLElement)}
													aria-label="Toggle {dbName} system stored procedures"
												>
													<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has(`dbgroup:${dbName}:system_procedures`) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
													<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>
													<span class="text-xs opacity-60 ml-0.5">System Stored Procedures</span>
													<span class="ml-auto badge badge-ghost badge-xs">{dbSystemProcedures.length}</span>
												</button>
												{#if expandedGroups.has(`dbgroup:${dbName}:system_procedures`)}
													{#each dbSystemProcedures as proc (`sys:${proc.schema}:${proc.obj_schema}:${proc.name}`)}
														<div class="w-full flex items-center hover:bg-base-300 rounded" role="group" oncontextmenu={(e) => onRightClick(e, 'procedure', proc.name, '', proc.schema, proc.obj_schema)}>
															<button class="flex items-center gap-1 flex-1 min-w-0 pl-[90px] pr-2 py-px text-left rounded {isSelected('procedure', proc.name) ? 'bg-primary/10 text-primary' : ''}" onclick={() => selectNode('procedure', proc.name)} ondblclick={() => openTabFrom('procedure', proc.name, proc.schema, proc.obj_schema)} aria-label="{proc.name}">
																<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>
																<span class="truncate text-sm">{displayObjectLabel(proc.name, proc.obj_schema)}</span>
															</button>
														</div>
													{/each}
												{/if}
											{/if}
										{/if}
									{/if}
									<div class="flex items-center gap-1 pl-14 pr-2 py-px opacity-60 rounded"><svg class="w-2.5 h-2.5 shrink-0 opacity-35" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg><span class="text-xs">Functions</span></div>
									<div class="flex items-center gap-1 pl-14 pr-2 py-px opacity-60 rounded"><svg class="w-2.5 h-2.5 shrink-0 opacity-35" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg><span class="text-xs">Database Triggers</span></div>
								{/if}
							{/if}
						{/each}
					{/if}
				{:else}
				<!-- Tables group -->
				{#if tables.length > 0 || !q}
					<button
						class="w-full flex items-center gap-1 pl-4 pr-2 py-0.5 hover:bg-base-300 rounded text-left"
						onclick={(e) => toggleGroup('tables', e.currentTarget as HTMLElement)}
						oncontextmenu={(e) => onRightClick(e, 'tables_group', 'Tables', '', '', '')}
						aria-label="Toggle Tables group"
					>
						<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has('tables') ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
						<!-- Table grid icon -->
						<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>
						</svg>
					<span class="text-xs font-semibold opacity-60 ml-0.5">Tables</span>
					<span class="ml-auto badge badge-ghost badge-xs">{tables.length}</span>
					</button>

					{#if expandedGroups.has('tables')}
					{#each tables as tbl, i (tbl.schema + ':' + tbl.name)}
					{#if isMultiSchema && (i === 0 || tables[i - 1].schema !== tbl.schema)}
						<button
							class="flex items-center gap-1 w-full pl-5 pr-2 pt-1 pb-px hover:bg-base-200 text-left select-none"
							onclick={() => toggleDatabaseFolder(tbl.schema)}
							aria-label="Toggle {tbl.schema} tables"
						>
							<svg class="w-2.5 h-2.5 shrink-0 opacity-40 transition-transform duration-150 {collapsedDbGroups.has(tbl.schema) ? '' : 'rotate-90'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>
							<span class="text-[10px] font-bold text-base-content/40 uppercase tracking-wider">{tbl.schema}</span>
						</button>
					{/if}
					{#if !isMultiSchema || !collapsedDbGroups.has(tbl.schema)}
						<!-- Table row: chevron (expand-only) + name (select/dblclick=tab) -->
						<div
							class="w-full flex items-center gap-2 hover:bg-base-300 rounded group/tblrow"
							role="group"
							oncontextmenu={(e) => onRightClick(e, 'table', tbl.name, '', tbl.schema, tbl.obj_schema)}
						>
							<button
								class="flex items-center justify-center shrink-0 pl-6 w-9 h-5"
								onclick={() => toggleItem('t:' + tbl.name)}
								aria-label="Toggle table {tbl.name}"
							>
								<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedItems.has('t:' + tbl.name) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
							</button>
							<button
								class="flex items-center gap-1 flex-1 min-w-0 pr-2 py-0.5 text-left rounded {isSelected('table', tbl.name) ? 'bg-primary/10 text-primary' : ''}"
								onclick={() => selectNode('table', tbl.name)}
								ondblclick={() => openTabFrom('table', tbl.name, tbl.schema, tbl.obj_schema)}
								aria-label="{tbl.name}"
							>
								<svg class="w-3 h-3 shrink-0 text-primary opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/>
								</svg>
								<span class="truncate flex-1 text-sm ml-0.5">{displayObjectLabel(tbl.name, tbl.obj_schema)}</span>
							</button>
							<button
								class="shrink-0 pr-1 opacity-0 group-hover/tblrow:opacity-50 hover:!opacity-100 text-warning"
								onclick={(e) => { e.stopPropagation(); dropTableInline(tbl.name); }}
								title="Drop table"
								aria-label="Drop table {tbl.name}"
							>
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
							</button>
						</div>
							{#if expandedItems.has('t:' + tbl.name)}
									<div class="flex flex-col pr-2" style={LEGACY_TABLE_CHILDREN_WRAP_STYLE}>
										<!-- 🔍 SEARCH: "db-tree table subtree offset" | "db-tree child groups anchor" - keep every expanded child group anchored under the table label block -->
										<!-- CRITICAL for next agent:
										1) Columns, Indexes, and Triggers must share the same wrapper so they shift together.
										2) subgroup headers start 10px inside the nested subtree; child rows stay further indented beneath their header.
										3) do-not-break rule: if table-row indent changes, update wrapper margins instead of reintroducing per-row pl-19/pl-20 drift. -->
										<button
											class="w-full flex items-center gap-1 pr-2 py-px hover:bg-base-300 rounded text-left"
											style={COLUMN_GROUP_HEADER_STYLE}
											onclick={() => toggleSubGroup('col:' + tbl.name)}
											aria-label="Toggle columns for {tbl.name}"
										>
											<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedSubGroups.has('col:' + tbl.name) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
											<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
												<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M12 3v18"/>
											</svg>
											<span class="text-xs opacity-60 ml-0.5">Columns</span>
											<span class="ml-auto badge badge-ghost badge-xs">{tbl.columns.length}</span>
										</button>
										{#if expandedSubGroups.has('col:' + tbl.name)}
											{#each tbl.columns as col (col.name)}
												<button
													class="flex items-center gap-1 pr-2 py-px text-sm hover:bg-base-300 rounded w-full text-left {isSelectedSub('column', tbl.name, col.name) ? 'bg-primary/10 text-primary' : ''}"
													style={COLUMN_GROUP_CHILD_STYLE}
													onclick={() => setSelectedNode(`column:${connectionId}:${tbl.name}:${col.name}`)}
													ondblclick={() => openSubItemTab(tbl.name, 'structure')}
													oncontextmenu={(e) => onRightClick(e, 'column', col.name, tbl.name)}
													aria-label="{col.name}"
												>
													{#if col.is_primary}<span class="text-xs font-bold text-warning shrink-0">PK</span>{/if}
													<svg class="w-3 h-3 shrink-0 opacity-40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
														<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>
													</svg>
													<div class="flex items-center gap-2 min-w-0 flex-1">
														<span class="truncate min-w-0 ml-0.5">{col.name}</span>
														<span class="font-mono text-xs opacity-60 shrink-0">{col.data_type}</span>
														{#if !col.nullable}<span class="text-xs text-error opacity-60 shrink-0">NN</span>{/if}
													</div>
												</button>
											{/each}
										{/if}

										{#if tbl.indexes && tbl.indexes.length > 0}
											<button
												class="w-full flex items-center gap-1 pr-2 py-px hover:bg-base-300 rounded text-left"
												style={COLUMN_GROUP_HEADER_STYLE}
												onclick={() => toggleSubGroup('idx:' + tbl.name)}
												aria-label="Toggle indexes for {tbl.name}"
											>
												<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedSubGroups.has('idx:' + tbl.name) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
												<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
													<path d="M4 6h16M4 10h16M4 14h10M4 18h6"/>
												</svg>
												<span class="text-xs opacity-60 ml-0.5">Indexes</span>
												<span class="ml-auto badge badge-ghost badge-xs">{tbl.indexes.length}</span>
											</button>
											{#if expandedSubGroups.has('idx:' + tbl.name)}
												{#each tbl.indexes as idx (idx.name)}
													<button
														class="flex items-center gap-1 pr-2 py-px w-full text-left hover:bg-base-300 rounded {isSelectedSub('index', tbl.name, idx.name) ? 'bg-primary/10 text-primary' : ''}"
														style={COLUMN_GROUP_CHILD_STYLE}
														onclick={() => handleIndexClick(idx, tbl.name)}

														oncontextmenu={(e) => onRightClick(e, 'index', idx.name, tbl.name)}
														aria-label="Index {idx.name}"
													>
														<span class="text-xs opacity-40">⊙</span>
														<span class="truncate flex-1 text-sm">{idx.name}</span>
															{#if idx.origin === 'pk'}<svg class="w-3 h-3 shrink-0 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="17" r="4"/><path d="M10.85 13.15l8.15-8.15 2 2-1 1 1 1-2 2-1-1-2 1"/></svg>{/if}
														{#if idx.unique}<span class="text-xs text-accent opacity-60">U</span>{/if}
														{#if idx.partial}<span class="text-xs opacity-40">P</span>{/if}
													</button>
												{/each}
											{/if}








										{/if}

										{#if tbl.triggers && tbl.triggers.length > 0}
											<button
												class="w-full flex items-center gap-1 pr-2 py-px hover:bg-base-300 rounded text-left"
												style={COLUMN_GROUP_HEADER_STYLE}
												onclick={() => toggleSubGroup('trg:' + tbl.name)}
												aria-label="Toggle triggers for {tbl.name}"
											>
												<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedSubGroups.has('trg:' + tbl.name) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
												<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
													<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
												</svg>
												<span class="text-xs opacity-60 ml-0.5">Triggers</span>
												<span class="ml-auto badge badge-ghost badge-xs">{tbl.triggers.length}</span>
											</button>
											{#if expandedSubGroups.has('trg:' + tbl.name)}
												{#each tbl.triggers as trg (trg.name)}
													<button
														class="flex items-center gap-1 pr-2 py-px w-full text-left hover:bg-base-300 rounded {isSelectedSub('trigger', tbl.name, trg.name) ? 'bg-primary/10 text-primary' : ''}"
														style={COLUMN_GROUP_CHILD_STYLE}
														onclick={() => setSelectedNode(`trigger:${connectionId}:${tbl.name}:${trg.name}`)}
														ondblclick={() => openSubItemTab(tbl.name, 'ddl')}
														oncontextmenu={(e) => onRightClick(e, 'trigger', trg.name, tbl.name)}
														aria-label="Trigger {trg.name}"
													>
														<span class="text-xs opacity-40">⚡</span>
														<span class="truncate flex-1 text-sm">{trg.name}</span>
														<span class="text-xs opacity-40 shrink-0">{trg.timing} {trg.event}</span>
													</button>
												{/each}
											{/if}








										{/if}
									</div>
							{/if}
						{/if}
						{/each}
					{/if}
				{/if}

				<!-- Views group -->
				{#if views.length > 0}
					<button
						class="w-full flex items-center gap-1 pl-4 pr-2 py-0.5 hover:bg-base-300 rounded text-left mt-0.5"
						onclick={(e) => toggleGroup('views', e.currentTarget as HTMLElement)}
						oncontextmenu={(e) => onRightClick(e, 'views_group', '', '')}
						aria-label="Toggle Views group"
					>
						<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has('views') ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
						<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
						</svg>
					<span class="text-xs font-semibold opacity-60 ml-0.5">Views</span>
					<span class="ml-auto badge badge-ghost badge-xs">{views.length}</span>
					</button>

					{#if expandedGroups.has('views')}
					{#each views as v, i (v.schema + ':' + v.name)}
					{#if isMultiSchema && (i === 0 || views[i - 1].schema !== v.schema)}
						<button
							class="flex items-center gap-1 w-full pl-5 pr-2 pt-1 pb-px hover:bg-base-200 text-left select-none"
							onclick={() => toggleDatabaseFolder(v.schema)}
							aria-label="Toggle {v.schema} views"
						>
							<svg class="w-2.5 h-2.5 shrink-0 opacity-40 transition-transform duration-150 {collapsedDbGroups.has(v.schema) ? '' : 'rotate-90'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>
							<span class="text-[10px] font-bold text-base-content/40 uppercase tracking-wider">{v.schema}</span>
						</button>
					{/if}
					{#if !isMultiSchema || !collapsedDbGroups.has(v.schema)}
						<!-- View row: chevron (expand-only) + name (select/dblclick=tab) -->
						<div
							class="w-full flex items-center hover:bg-base-300 rounded"
							role="group"
							oncontextmenu={(e) => onRightClick(e, 'view', v.name, '')}
						>
							<button
								class="flex items-center justify-center shrink-0 pl-6 w-9 h-5"
								onclick={() => toggleItem('v:' + v.name)}
								aria-label="Toggle view {v.name}"
							>
								<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedItems.has('v:' + v.name) ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
							</button>
							<button
								class="flex items-center gap-1 flex-1 min-w-0 pr-2 py-0.5 text-left rounded {isSelected('view', v.name) ? 'bg-primary/10 text-primary' : ''}"
								onclick={() => selectNode('view', v.name)}
								ondblclick={() => openTabFrom('view', v.name)}
								aria-label="{v.name}"
							>
								<svg class="w-3 h-3 shrink-0 text-secondary opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
								</svg>
								<span class="truncate flex-1 text-sm ml-0.5">{displayObjectLabel(v.name, v.obj_schema)}</span>
							</button>
						</div>
							{#if expandedItems.has('v:' + v.name)}
								{#each v.columns as col (col.name)}
							<button
								class="flex items-center gap-1 pl-10 pr-2 py-px text-sm hover:bg-base-300 rounded w-full text-left"
								onclick={() => setSelectedNode(`column:${connectionId}:${v.name}:${col.name}`)}
								ondblclick={() => openTabFrom('view', v.name)}
								oncontextmenu={(e) => onRightClick(e, 'column', col.name, v.name)}
								aria-label="{col.name}"
							>
								<span class="truncate flex-1">{col.name}</span>
								<span class="font-mono text-xs opacity-60 shrink-0">{col.data_type}</span>
							</button>
								{/each}
							{/if}
					{/if}
					{/each}
				{/if}
				{/if}

				<!-- 🔍 SEARCH: "db-tree saved queries group" — placeholder; no backend storage yet -->
				<!-- CRITICAL for next agent: queryId = UUID from saved_queries table (Phase D) -->
				{#if !q}
					<button
						class="w-full flex items-center gap-1 pl-4 pr-2 py-0.5 hover:bg-base-300 rounded text-left mt-0.5"
						onclick={(e) => toggleGroup('queries', e.currentTarget as HTMLElement)}
						aria-label="Toggle Saved Queries group"
					>
						<svg class="w-3 h-3 shrink-0 opacity-50 transition-transform duration-200 {expandedGroups.has('queries') ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
						<svg class="w-3 h-3 shrink-0 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>
						</svg>
						<span class="text-xs font-semibold opacity-60 ml-0.5">Saved Queries</span>
					</button>
					{#if expandedGroups.has('queries')}
						<p class="pl-9 py-0.5 text-xs opacity-30 italic">No saved queries yet.</p>
					{/if}
				{/if}
				{/if}
			{/if}
		{/if}
	{/if}
</div>

<!-- Context menu -->
{#if ctxMenu}
	<!-- 🔍 SEARCH: "db-tree ctx popup" | "ctx menu popup width" — fit-content width + X close button -->
	<!-- CRITICAL for next agent:
	     1) flex-col is required here so menu buttons stack in one vertical list instead of flowing into two columns.
	     2) The close button is absolute so there is NO empty header row; visually it sits on the first action row.
	     3) w-max + whitespace-nowrap ensures width fits text (not stretched to panel width).
	     4) X button calls closeCtxMenu and stopPropagation to avoid window click firing again -->
	<div
		class="fixed z-50 flex flex-col items-stretch bg-base-300 border border-base-300 shadow-lg rounded py-1 text-sm w-max whitespace-nowrap"
		style="left:{ctxMenu.x}px; top:{ctxMenu.y}px"
		role="menu"
		tabindex="-1"
		onclick={(e) => e.stopPropagation()}
		onkeydown={(e) => e.key === 'Escape' && closeCtxMenu()}
	>
		<button
			class="absolute top-1 right-1 btn btn-ghost btn-xs !px-1 opacity-40 hover:opacity-100 z-10"
			onclick={(e) => { e.stopPropagation(); closeCtxMenu(); }}
			title="Close"
			aria-label="Close menu"
		><svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
		<!-- ── Database node ─────────────────────────────── -->
		{#if ctxMenu.kind === 'database'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_table')}>New Table…</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_view')}>New View…</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={toggleContextBookmark}>{ctxBookmarkExists ? 'Remove DB Bookmark' : 'Bookmark the DB'}</button>
			<div class="border-t border-base-300 my-0.5"></div>
			{#if ctxMenu.schema?.trim()}
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh_tables')}>Refresh Tables</button>
			{:else}
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_properties')}>Properties</button>
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
				<div class="border-t border-base-300 my-0.5"></div>
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-error" onclick={() => ctxAction('close_db')}>Close Database</button>
			{/if}
		{/if}

		<!-- ── Databases group node ─────────────────────── -->
		{#if ctxMenu.kind === 'databases_group'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh_databases')}>Refresh</button>
		{/if}

		<!-- ── Tables group node ────────────────────────── -->
		{#if ctxMenu.kind === 'tables_group'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_table')}>New Table…</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh_tables')}>Refresh</button>
		{/if}

		<!-- ── Programmability group node ────────────────── -->
		{#if ctxMenu.kind === 'programmability_group'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_procedure')}>Create Procedure…</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
		{/if}

		<!-- ── Stored procedures group node ──────────────── -->
		{#if ctxMenu.kind === 'procedures_group'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_procedure')}>Create Procedure…</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: withDatabaseContextSql('-- MSSQL Stored Procedures playground', ctxMenu?.schema ?? '') }))}>Open Query Lab</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
		{/if}

		<!-- ── Table node ─────────────────────────────────── -->
		{#if ctxMenu.kind === 'table'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_data')}>Open Data</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('edit_data')}>Edit Data</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_structure')}>Edit Structure</button>
			{#if connectionDriver === 'mssql'}
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('generate_test_data')}>Generate Test Data</button>
			{/if}
			{#if connectionDriver === 'mssql'}
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_table_procedure')}>New Stored Procedure</button>
			{/if}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('create_index')}>Create Index…</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('create_trigger')}>Create Trigger…</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={toggleContextBookmark}>{ctxBookmarkExists ? 'Remove Table Bookmark' : 'Bookmark the table'}</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<!-- Generate SQL submenu -->
			<div
				class="relative"
				role="menuitem"
				tabindex="-1"
				onmouseenter={() => (sqlSubOpen = true)}
				onmouseleave={() => (sqlSubOpen = false)}
			>
				<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs flex items-center justify-between">
					<span>Generate SQL</span>
					<svg class="w-3 h-3 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
				</button>
				{#if sqlSubOpen}
					<div class="absolute left-full top-0 bg-base-300 border border-base-300 shadow-lg rounded py-1 min-w-40 z-10">
						<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('select')}>SELECT *</button>
						<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('insert')}>INSERT</button>
						<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('gen_update')}>UPDATE</button>
						<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('gen_delete')}>DELETE</button>
						<div class="border-t border-base-300 my-0.5"></div>
						<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('gen_create')}>CREATE TABLE</button>
						<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('gen_drop')}>DROP TABLE</button>
					</div>
				{/if}
			</div>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('export_data')}>Export Data</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('import_data')}>Import Data</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('rename')}>Rename</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('duplicate')}>Duplicate Table</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-warning" onclick={() => ctxAction('erase_data')}>Erase Table Data</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-warning" onclick={() => ctxAction('drop')}>Drop Table</button>
		{/if}

		<!-- ── Views group node ──────────────────────────── -->
		{#if ctxMenu.kind === 'views_group'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs font-medium text-primary" onclick={() => ctxAction('new_view')}>New View…</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
		{/if}

		<!-- ── View node ──────────────────────────────────── -->
		{#if ctxMenu.kind === 'view'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_data')}>Open Data</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_ddl')}>Show DDL</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('select')}>SELECT * … LIMIT 50</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('copy_name')}>Copy Name</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-error" onclick={() => ctxAction('drop')}>DROP VIEW …</button>
		{/if}

		<!-- ── Column node ────────────────────────────────── -->
		{#if ctxMenu.kind === 'column'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_structure')}>Edit Column</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('copy_name')}>Copy Name</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('copy_full_name')}>Copy Full Name</button>
		{/if}

		<!-- ── Index node ─────────────────────────────────── -->
		{#if ctxMenu.kind === 'index'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_indexes')}>Show Indexes</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('copy_name')}>Copy Name</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-error" onclick={() => ctxAction('drop')}>DROP INDEX …</button>
		{/if}

		<!-- ── Trigger node ───────────────────────────────── -->
		{#if ctxMenu.kind === 'trigger'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_ddl')}>Show DDL</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('copy_name')}>Copy Name</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-error" onclick={() => ctxAction('drop')}>DROP TRIGGER …</button>
		{/if}

		<!-- ── Procedure node ────────────────────────────── -->
		{#if ctxMenu.kind === 'procedure'}
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('run_procedure')}>Run Procedure</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('edit_procedure')}>Edit Procedure</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('open_definition')}>Open Definition</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('script_create_or_alter')}>Script As · CREATE OR ALTER</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('script_drop')}>Script As · DROP</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('script_exec')}>Script As · EXEC</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('copy_name')}>Copy Name</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('rename_procedure')}>Rename</button>
			<div class="border-t border-base-300 my-0.5"></div>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs" onclick={() => ctxAction('refresh')}>Refresh</button>
			<button class="w-full px-3 py-1 text-left hover:bg-base-300 text-xs text-error" onclick={() => ctxAction('drop')}>Drop Procedure</button>
		{/if}
	</div>
{/if}

<!-- 🔍 SEARCH: "db-tree confirm danger dialog" — inline modal; no DaisyUI <dialog> to avoid portal issues -->
{#if confirmDialog}
	<!-- Backdrop -->
	<div
		class="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center"
		role="dialog"
		aria-modal="true"
		aria-label="Confirm {confirmDialog.action}"
	>
		<div class="bg-base-200 border border-warning/40 shadow-2xl rounded-lg p-5 w-96 flex flex-col gap-4">
			<div class="flex items-center gap-2">
				<svg class="w-5 h-5 text-warning shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
					<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
				</svg>
				<span class="font-semibold text-sm">Confirm DROP</span>
			</div>
			<p class="text-sm">
				This will permanently drop <strong class="text-warning">{confirmDialog.name}</strong>
				({confirmDialog.kind}). This action cannot be undone.
			</p>
			<pre class="font-mono text-xs bg-base-300 rounded p-2 text-warning whitespace-pre-wrap">{confirmDialog.sql}</pre>
			<label class="flex items-center gap-2 text-xs cursor-pointer select-none">
				<input type="checkbox" class="checkbox checkbox-xs checkbox-warning" bind:checked={doNotAskAgain} />
				Do not ask again
			</label>
			<div class="flex justify-end gap-2">
				<button class="btn btn-ghost btn-sm" onclick={() => (confirmDialog = null)}>Cancel</button>
				<button class="btn btn-warning btn-sm" onclick={executeConfirmed}>DROP</button>
			</div>
		</div>
	</div>
{/if}


