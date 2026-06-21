// 🔍 SEARCH: "workspace store" | "P2 tab management"
// CRITICAL for next agent:
// 1) openTab uses tabId as the dedup key — calling it twice for same tabId only focuses, no duplicate
// 2) invalidateForDb closes all tabs for a dbId (used on Close Database)
// 3) invalidateTabViews marks cache stale for given dbId + view kinds (schema change, data change)
// 4) selectedNodeId is the P1 tree node id — updated by P1 on click, by P2 on tab activate
// 5) nodeId format: `db:{dbId}` | `table:{dbId}:{name}` | `view:{dbId}:{name}` | `column:{dbId}:{table}:{col}` etc.

import { writable, get, derived } from 'svelte/store';
import { connections } from './connection.store';
import type {
	WorkspaceTab,
	WorkspaceTabId,
	WorkspaceTabView,
	WorkspaceTabCache,
	WorkspaceState,
} from '../types/db1hub.types';
import { NODE_DEFAULT_VIEW } from '../types/db1hub.types';

// ─── internal state ────────────────────────────────────────────────────────
const _state = writable<WorkspaceState>({
	selectedNodeId: null,
	activeTabId:    null,
	tabs:           [],
	tabCache:       {},
});

// ─── public read-only stores ───────────────────────────────────────────────
export const workspaceState = { subscribe: _state.subscribe };

export const activeTabs    = derived(_state, (s) => s.tabs);
export const activeTabId   = derived(_state, (s) => s.activeTabId);
export const selectedNodeId = derived(_state, (s) => s.selectedNodeId);

// ─── helpers ──────────────────────────────────────────────────────────────

// 🔍 SEARCH: "workspace buildTabId"
export function buildTabId(
	kind: WorkspaceTab['kind'],
	dbId: string,
	objectName: string,
	view: WorkspaceTabView,
): WorkspaceTabId {
	if (kind === 'db')                return `db:${dbId}:properties` as WorkspaceTabId;
	if (kind === 'help')              return `help:${dbId}` as WorkspaceTabId;
	if (kind === 'query')             return `query:${dbId}:${objectName}` as WorkspaceTabId;
	if (kind === 'import-export')     return `import-export:${dbId}:${objectName}` as WorkspaceTabId;
	if (kind === 'create-collection') return `create-collection:${dbId}` as WorkspaceTabId;
	return `${kind}:${dbId}:${objectName}:${view}` as WorkspaceTabId;
}

export type Db1HubBookmarkKind = 'database' | 'table';

export interface Db1HubBookmarkTarget {
	kind: Db1HubBookmarkKind;
	connectionId: string;
	name: string;
	connectionLabel?: string;
	databaseName?: string;
	sqlSchema?: string;
}

const DB1HUB_BOOKMARK_PREFIX = 'db1hub://bookmark';

// 🔍 SEARCH: "db1hub bookmark path" | "db1hub bookmark parse"
// CRITICAL for next agent:
// 1) DB bookmarks use a synthetic db1hub:// path so they can live in the shared bookmarks store.
// 2) databaseName = MSSQL database, sqlSchema = SQL schema (dbo); both must round-trip for table bookmarks.
// 3) Keep this format centralized so TopBar + P1 context menus never drift.
export function buildDb1HubBookmarkPath(target: Db1HubBookmarkTarget): string {
	const params = new URLSearchParams();
	params.set('kind', target.kind);
	params.set('connectionId', target.connectionId);
	params.set('name', target.name);
	if (target.connectionLabel?.trim()) params.set('connectionLabel', target.connectionLabel.trim());
	if (target.databaseName?.trim()) params.set('databaseName', target.databaseName.trim());
	if (target.sqlSchema?.trim()) params.set('sqlSchema', target.sqlSchema.trim());
	return `${DB1HUB_BOOKMARK_PREFIX}?${params.toString()}`;
}

export function parseDb1HubBookmarkPath(path: string): Db1HubBookmarkTarget | null {
	if (!path?.startsWith(DB1HUB_BOOKMARK_PREFIX)) return null;
	try {
		const url = new URL(path);
		const kind = url.searchParams.get('kind');
		const connectionId = url.searchParams.get('connectionId')?.trim() ?? '';
		const name = url.searchParams.get('name')?.trim() ?? '';
		if ((kind !== 'database' && kind !== 'table') || !connectionId || !name) return null;
		return {
			kind,
			connectionId,
			name,
			connectionLabel: url.searchParams.get('connectionLabel')?.trim() || undefined,
			databaseName: url.searchParams.get('databaseName')?.trim() || undefined,
			sqlSchema: url.searchParams.get('sqlSchema')?.trim() || undefined,
		};
	} catch {
		return null;
	}
}

export function buildDb1HubBookmarkEntry(target: Db1HubBookmarkTarget): {
	path: string;
	name: string;
	isDir: boolean;
} {
	const databaseLabel = target.databaseName?.trim() || target.name.trim() || target.connectionLabel?.trim() || 'Database';
	const tableLabel = target.sqlSchema?.trim() ? `${target.sqlSchema.trim()}.${target.name.trim()}` : target.name.trim();
	return {
		path: buildDb1HubBookmarkPath(target),
		name: target.kind === 'database' ? databaseLabel : tableLabel,
		isDir: target.kind === 'database',
	};
}

export function navigateToDb1HubBookmarkPath(path: string): Db1HubBookmarkTarget | null {
	const target = parseDb1HubBookmarkPath(path);
	if (!target) return null;

	if (target.kind === 'table') {
		setSelectedNode(`table:${target.connectionId}:${target.name}`);
		openTableContext(
			target.connectionId,
			target.name,
			'data',
			target.databaseName || undefined,
			target.sqlSchema || undefined,
		);
	} else {
		setSelectedNode(`db:${target.connectionId}`);
	}

	return target;
}

// Derive a human-readable label for a new tab
function buildLabel(kind: WorkspaceTab['kind'], objectName: string, view: WorkspaceTabView): string {
	if (kind === 'db')             return `Properties`;
	if (kind === 'help')           return 'Help';
	if (kind === 'query')          return objectName || 'Query';
	if (kind === 'create-table')      return 'New Table';
	if (kind === 'create-view')       return 'New View';
	if (kind === 'create-collection') return 'Create Collection';
	if (kind === 'edit-table')        return `Edit: ${objectName}`;
	// 🔍 SEARCH: "procedure sp tab label" | "procedure tab label"
	// CRITICAL for next agent:
	// 1) Existing stored procedures should surface as SP tabs in P2 so tree double-click matches the dedicated SP terminology.
	// 2) Keep the procedure name in the label so multiple open procedures remain distinguishable.
	// 3) This is label-only; the actual editor component is still routed by kind==='procedure'.
	if (kind === 'procedure')         return objectName ? `SP: ${objectName}` : 'New Stored Procedure';
	if (kind === 'import-export')     return objectName ? `Import/Export · ${objectName}` : 'Import / Export';
	// 🔍 SEARCH: "table context tab labels" — no object name prefix, just view name
	const viewLabel: Record<WorkspaceTabView, string> = {
		data:           'Data',
		structure:      'Structure',
		indexes:        'Indexes',
		sp:             'SP',
		'test-data':    'Test Data',
		ddl:            'SQL',
		query:          'Queries',
		properties:     'Properties',
		triggers:       'Triggers',
		'import-export':'Import/Export',
	};
	return viewLabel[view] ?? view;
}

// ─── open / focus tab ─────────────────────────────────────────────────────

// 🔍 SEARCH: "workspace openTab"
// CRITICAL for next agent:
// If tabId already exists → just set activeTabId (focus).
// Else → insert new tab and set active.
export function openTab(tab: Omit<WorkspaceTab, 'label'>): void {
	const label = buildLabel(tab.kind, tab.objectName, tab.view);
	_state.update((s) => {
		const exists = s.tabs.some((t) => t.tabId === tab.tabId);
		const tabs = exists ? s.tabs : [...s.tabs, { ...tab, label }];
		return { ...s, tabs, activeTabId: tab.tabId };
	});
}

// Convenience: open by node context (P1 double-click)
export function openNodeTab(opts: {
	kind: WorkspaceTab['kind'];
	dbId: string;
	objectName: string;
	view?: WorkspaceTabView;
	schema?: string;
	sqlSchema?: string;
}): void {
	const nodeKind = opts.kind === 'db' ? 'database' : opts.kind;
	const view = opts.view ?? NODE_DEFAULT_VIEW[nodeKind] ?? 'data';
	const tabId = buildTabId(opts.kind, opts.dbId, opts.objectName, view);
	openTab({
		tabId,
		kind: opts.kind,
		view,
		dbId: opts.dbId,
		objectName: opts.objectName,
		objectSchema: opts.schema,
		objectSqlSchema: opts.sqlSchema,
	});
}

// ─── close tab ────────────────────────────────────────────────────────────

export function closeTab(tabId: WorkspaceTabId): void {
	_state.update((s) => {
		const idx  = s.tabs.findIndex((t) => t.tabId === tabId);
		const tabs = s.tabs.filter((t) => t.tabId !== tabId);
		let activeTabId = s.activeTabId;
		if (activeTabId === tabId) {
			const next = tabs[idx] ?? tabs[idx - 1] ?? null;
			activeTabId = next?.tabId ?? null;
		}
		const tabCache = { ...s.tabCache };
		delete tabCache[tabId];
		return { ...s, tabs, activeTabId, tabCache };
	});
}

// ─── activate tab (P2 tab click) ──────────────────────────────────────────

export function activateTab(tabId: WorkspaceTabId): void {
	_state.update((s) => {
		if (!s.tabs.some((t) => t.tabId === tabId)) return s;
		return { ...s, activeTabId: tabId };
	});
}

// ─── selection sync ───────────────────────────────────────────────────────

// 🔍 SEARCH: "workspace setSelectedNode"
// Called by P1 on single-click (no tab open)
export function setSelectedNode(nodeId: string | null): void {
	_state.update((s) => ({ ...s, selectedNodeId: nodeId }));
}

// ─── close all tabs for a database (Close Database action) ────────────────

// 🔍 SEARCH: "workspace invalidateForDb"
export function invalidateForDb(dbId: string): void {
	_state.update((s) => {
		const tabs = s.tabs.filter((t) => t.dbId !== dbId);
		let activeTabId = s.activeTabId;
		if (activeTabId && !tabs.some((t) => t.tabId === activeTabId)) {
			activeTabId = tabs[tabs.length - 1]?.tabId ?? null;
		}
		const tabCache = Object.fromEntries(
			Object.entries(s.tabCache).filter(([k]) => {
				const tab = s.tabs.find((t) => t.tabId === k);
				return tab && tab.dbId !== dbId;
			})
		);
		return { ...s, tabs, activeTabId, tabCache };
	});
}

// ─── cache helpers ────────────────────────────────────────────────────────

// 🔍 SEARCH: "workspace invalidateTabViews"
// Schema change: pass views = ['structure','indexes','ddl']
// Data change:   pass views = ['data']
export function invalidateTabViews(dbId: string, objectName: string | null, views: WorkspaceTabView[]): void {
	_state.update((s) => {
		const tabCache = { ...s.tabCache };
		for (const tab of s.tabs) {
			if (tab.dbId !== dbId) continue;
			if (objectName !== null && tab.objectName !== objectName) continue;
			if (!views.includes(tab.view)) continue;
			tabCache[tab.tabId] = {
				...(tabCache[tab.tabId] ?? { tabId: tab.tabId, data: undefined, dirty: false, lastLoadedAt: 0 }),
				loading: false,
				dirty: true,
			};
		}
		return { ...s, tabCache };
	});
}

export function setTabCache(tabId: WorkspaceTabId, patch: Partial<WorkspaceTabCache>): void {
	_state.update((s) => {
		const existing = s.tabCache[tabId] ?? { tabId, loading: false, dirty: false, lastLoadedAt: 0, data: undefined };
		return {
			...s,
			tabCache: {
				...s.tabCache,
				[tabId]: { ...existing, ...patch } as WorkspaceTabCache,
			},
		};
	});
}

export function getTabCache(tabId: WorkspaceTabId): WorkspaceTabCache | undefined {
	return get(_state).tabCache[tabId];
}

// 🔍 SEARCH: "workspace openCreateTableTab" — opens Create New Table as a P2 tab (one per connection)
// CRITICAL for next agent:
// 1) tabId is create-table:{dbId} — opening again just re-focuses the existing tab
// 2) objectName is '' — P2-Workspace reads dbLabel/driver from the connections store
// 3) For MSSQL, schema = database name, sqlSchema = SQL schema; keep both on the tab so CreateTablePanel can create/open in the right context.
export function openCreateTableTab(dbId: string, schema?: string, sqlSchema?: string): void {
	const tabId = `create-table:${dbId}` as WorkspaceTabId;
	openTab({ tabId, kind: 'create-table', view: 'data', dbId, objectName: '', objectSchema: schema, objectSqlSchema: sqlSchema });
}

// 🔍 SEARCH: "workspace openCreateSpTab" — opens MSSQL New Procedure as a unified procedure/sp P2 tab
// CRITICAL for next agent:
// 1) tabId includes database + SQL schema context so each DB can keep one dedicated "new procedure" draft tab.
// 2) objectSchema = database name; objectSqlSchema = SQL schema (dbo).
// 3) Uses kind='procedure' + view='sp' so new and existing procedures share the same WorkspaceSpPanel interface.
export function openCreateSpTab(dbId: string, schema?: string, sqlSchema?: string): void {
	const dbKey = schema?.trim() || '_';
	const sqlKey = sqlSchema?.trim() || '_';
	const tabId = `procedure-new:${dbId}:${dbKey}:${sqlKey}` as WorkspaceTabId;
	openTab({ tabId, kind: 'procedure', view: 'sp', dbId, objectName: '', objectSchema: schema, objectSqlSchema: sqlSchema });
}

// 🔍 SEARCH: "workspace openCreateViewTab" — opens Create New View as a P2 tab (one per connection)
// CRITICAL for next agent:
// 1) tabId is create-view:{dbId} — one tab per connection, opening again just re-focuses
// 2) objectName is '' — P2-Workspace reads dbLabel/driver from the connections store
export function openCreateViewTab(dbId: string): void {
	const tabId = `create-view:${dbId}` as WorkspaceTabId;
	openTab({ tabId, kind: 'create-view', view: 'data', dbId, objectName: '' });
}

// 🔍 SEARCH: "workspace openCreateCollectionTab" — opens MongoDB Create Collection as a P2 tab
// CRITICAL for next agent:
// 1) Only valid for MongoDB connections (driver === 'mongodb')
// 2) One tab per connection — opening again just re-focuses
export function openCreateCollectionTab(dbId: string): void {
	const tabId = `create-collection:${dbId}` as WorkspaceTabId;
	openTab({ tabId, kind: 'create-collection', view: 'data', dbId, objectName: '' });
}

// 🔍 SEARCH: "workspace openProcedureTab" | "procedure sp view" — opens the MSSQL procedure editor in the SP tab slot
// CRITICAL for next agent:
// 1) tabId includes DB + SQL schema + procedure name so dbo.usp_X and audit.usp_X do not collide.
// 2) objectName stays the bare procedure name; display/render layers add schema prefix when needed.
// 3) view='sp' routes to the unified WorkspaceSpPanel so existing and new procedures share one editor.
export function openProcedureTab(dbId: string, procedureName: string, schema?: string, sqlSchema?: string): void {
	const dbKey = schema?.trim() || '_';
	const sqlKey = sqlSchema?.trim() || '_';
	const tabId = `procedure:${dbId}:${dbKey}:${sqlKey}:${procedureName}` as WorkspaceTabId;
	openTab({ tabId, kind: 'procedure', view: 'sp', dbId, objectName: procedureName, objectSchema: schema, objectSqlSchema: sqlSchema });
}

// 🔍 SEARCH: "workspace openTableViewTab" | "extra table view tab"
// CRITICAL for next agent:
// 1) Use this for table-scoped views that should open without resetting the full table context tab set.
// 2) tabId still dedupes by dbId + table + view, so repeated opens just focus the same tab.
// 3) Keeps MSSQL database/schema context on the tab so specialized panels stay scoped correctly.
export function openTableViewTab(
	dbId: string,
	tableName: string,
	view: WorkspaceTabView,
	schema?: string,
	sqlSchema?: string,
): void {
	const tabId = buildTabId('table', dbId, tableName, view);
	openTab({ tabId, kind: 'table', view, dbId, objectName: tableName, objectSchema: schema, objectSqlSchema: sqlSchema });
}

// 🔍 SEARCH: "workspace openTableContext" — close ALL tabs then open 6 table-context tabs
// CRITICAL for next agent:
// 1) Closes every open tab and clears tabCache
// 2) Opens: Structure(edit), Data, Indexes, Triggers, SQL(ddl), Queries(query), SP(sp)
// 3) Sets activeView as the initially active tab
// 4) schema = DB name for MSSQL multi-schema (e.g. 'fxasp') — stored as objectSchema on every tab
// 5) sqlSchema = SQL schema (e.g. 'dbo') — stored as objectSqlSchema; used with schema for 3-part FROM
export function openTableContext(
	dbId: string,
	tableName: string,
	activeView: WorkspaceTabView,
	schema?: string,
	sqlSchema?: string,
	options?: { spTemplateId?: string; spInitKey?: string },
): void {
	// 🔍 SEARCH: "workspace sqlite hide sp tab" | "table context driver views"
	// CRITICAL for next agent:
	// 1) SQLite table context must NOT create or show the SP tab; MSSQL keeps the existing SP workflow.
	// 2) Driver is resolved from the live connections store by dbId so callers do not need to pass extra flags.
	// 3) Do-not-break rule: if a hidden view like 'sp' is requested on SQLite, fall back to 'data' so tab activation stays valid.
	const connectionDriver = get(connections).find((c) => c.id === dbId)?.driver ?? 'sqlite';
	const views: WorkspaceTabView[] = connectionDriver === 'sqlite'
		? ['structure', 'data', 'indexes', 'triggers', 'ddl', 'query']
		: ['structure', 'data', 'indexes', 'triggers', 'ddl', 'query', 'sp'];
	const safeActiveView = views.includes(activeView) ? activeView : 'data';
	const newTabs: WorkspaceTab[] = views.map((view) => ({
		tabId: `table:${dbId}:${tableName}:${view}` as WorkspaceTabId,
		label: buildLabel('table', tableName, view),
		kind: 'table' as const,
		view,
		dbId,
		objectName: tableName,
		objectSchema: schema,
		objectSqlSchema: sqlSchema,
		initialSpTemplateId: view === 'sp' ? options?.spTemplateId : undefined,
		spInitKey: view === 'sp' ? options?.spInitKey : undefined,
	}));
	const activeTabId = `table:${dbId}:${tableName}:${safeActiveView}` as WorkspaceTabId;
	_state.update((s) => ({
		...s,
		tabs: newTabs,
		activeTabId,
		tabCache: {},
	}));
}
